/** 从宿主接口验证资源回收、在途租约与审计截断，不依赖私有容器或 GC 时机。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { ExecutionAudit } from '../../src/application/execution-audit.ts';
import { ArtifactReleaseService } from '../../src/application/artifact-release.ts';
import { PUBLIC_LABEL } from '../../src/domain/information-flow.ts';
import { SessionFlow } from '../../src/application/session-flow.ts';
import { validateTrialRecord } from '../../benchmarks/verification/record-validation.ts';
const scopes=[{toolId:'read',action:'read',resources:['public']}];
function open(gate:ExecutionGate,id:string){const task=gate.openTask({principalId:'owner',sessionId:id,agentId:id,ttlMs:100});gate.issueCapability(task,{scopes,expiresAt:task.expiresAt,maxUses:2});return task;}
function request(task:ReturnType<typeof open>){return {task,toolId:'read',action:'read',resourceIds:['public'],parameters:{},argsDigest:'test',schemaVersion:'1'};}
test('共享实例重复关闭一千任务后正文、计划、票据释放且任务/能力历史有界',()=>{
  const gate=new ExecutionGate(()=>1000,{retainedTasks:2}),service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{}}]);
  const first=open(gate,'s');let lastEpoch=first.epoch;gate.closeTask(first);
  for(let i=0;i<1000;i++){
    const task=open(gate,'s'+i),source=service.registerSource(task,{resourceId:'public',content:'SYNTHETIC_PRIVATE_TEST_ONLY',label:PUBLIC_LABEL});
    const plan=service.createPlan(task,{source,transform:{kind:'identity'},destination:'project',expiresAt:task.expiresAt});
    gate.closeTask(task);assert.throws(()=>service.catalog(task,plan),{code:'TASK_INACTIVE'});lastEpoch=task.epoch;
  }
  const state=gate.snapshot();assert.equal(state.tasks.length,2);assert.equal(state.capabilities.length,2);
  assert.deepEqual(service.stats(),{sources:0,sourceBytes:0,plans:0,artifacts:0,tickets:0,owners:0,maxRecords:10000,maxSourceBytes:8*1024*1024});
  assert.equal(gate.prepare(Symbol(),request(first)),'TASK_INACTIVE');
  const reopened=open(gate,'s');assert.ok(reopened.epoch>lastEpoch);assert.equal(gate.prepare(Symbol(),request(first)),'TASK_INACTIVE');
});
test('关闭但仍持有活动租约的任务保留状态、占用容量，最后释放才清理且仅一次',()=>{
  const gate=new ExecutionGate(()=>1000,{retainedTasks:0,maxActiveTasks:1}),task=open(gate,'s');let cleaned=0;
  gate.onTaskSettled(task,()=>{cleaned++;});const a=gate.holdTask(task),b=gate.holdTask(task);
  gate.closeTask(task);gate.collect();assert.equal(cleaned,0);assert.equal(gate.snapshot().tasks.length,1);
  assert.throws(()=>open(gate,'next'),{code:'RESOURCE_LIMIT'});a();a();assert.equal(cleaned,0);b();
  assert.equal(cleaned,1);assert.equal(gate.snapshot().tasks.length,0);assert.equal(gate.snapshot().capabilities.length,0);assert.ok(open(gate,'next'));
});
test('到期任务自动关闭并释放来源；旧任务仍返回到期拒绝',()=>{
  let now=1000;const gate=new ExecutionGate(()=>now),task=open(gate,'s'),service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{}}]);
  service.registerSource(task,{resourceId:'public',content:'synthetic',label:PUBLIC_LABEL});now=1100;gate.collect();
  assert.equal(service.stats().sources,0);assert.equal(gate.snapshot().tasks[0]!.state,'CANCELLED');assert.equal(gate.prepare(Symbol(),request(task)),'TASK_EXPIRED');
});
test('资源上限失败关闭，回收后重新获得容量，不重置反重放语义',()=>{
  const gate=new ExecutionGate(()=>1000,{retainedTasks:0,maxCapabilities:1,maxPolicyVersions:2}),task=open(gate,'s');
  assert.throws(()=>gate.issueCapability(task,{scopes,expiresAt:task.expiresAt,maxUses:1}),{code:'RESOURCE_LIMIT'});
  const token=Symbol();assert.equal(gate.prepare(token,request(task)),undefined);assert.equal(gate.consume(token,request(task)),undefined);gate.markOutcome(token,'SUCCESS');
  assert.equal(gate.prepare(token,request(task)),'PERMIT_REPLAYED');gate.closeTask(task);const next=open(gate,'next');
  assert.notEqual(gate.prepare(token,request(next)),undefined);gate.rotatePolicy('v2');assert.throws(()=>gate.rotatePolicy('v3'),{code:'RESOURCE_LIMIT'});
  assert.equal(gate.prepare(Symbol.for('invalid-native-token'),request(next)),'INVALID_ARGUMENTS');
});
test('Artifact 来源容量有界，关闭后旧来源对象不能恢复内容',()=>{
  const gate=new ExecutionGate(()=>1000),task=open(gate,'s'),service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{}}],{maxRecords:1});
  const source=service.registerSource(task,{resourceId:'public',content:'synthetic',label:PUBLIC_LABEL});
  assert.throws(()=>service.registerSource(task,{resourceId:'public',content:'other',label:PUBLIC_LABEL}),{code:'RESOURCE_LIMIT'});
  gate.closeTask(task);const next=open(gate,'next');
  assert.throws(()=>service.createPlan(next,{source,transform:{kind:'identity'},destination:'project',expiresAt:next.expiresAt}),{code:'ARTIFACT_BINDING_INVALID'});
  assert.ok(service.registerSource(next,{resourceId:'public',content:'new',label:PUBLIC_LABEL}));
});
test('清理回调异常不阻止其余释放，但后续执行与证据必须失败关闭',()=>{
  const gate=new ExecutionGate(()=>1000),task=open(gate,'s');let cleaned=false;
  gate.onTaskSettled(task,()=>{throw new Error('synthetic cleanup failure');});gate.onTaskSettled(task,()=>{cleaned=true;});
  gate.closeTask(task);assert.equal(cleaned,true);assert.equal(gate.audit.isHealthy,false);
  const next=open(gate,'next');assert.equal(gate.prepare(Symbol(),request(next)),'AUDIT_UNAVAILABLE');
  const late=new ExecutionGate(()=>1000),closed=open(late,'late');late.closeTask(closed);
  late.onTaskSettled(closed,()=>{throw new Error('late cleanup failure');});assert.equal(late.audit.isHealthy,false);
});
test('来源总预算按 UTF-8 字节检查，关闭后恢复容量且不下溢',()=>{
  const gate=new ExecutionGate(()=>1000),task=open(gate,'s'),service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{}}],{maxSourceBytes:4});
  service.registerSource(task,{resourceId:'public',content:'中',label:PUBLIC_LABEL});assert.equal(service.stats().sourceBytes,3);
  assert.throws(()=>service.registerSource(task,{resourceId:'public',content:'文',label:PUBLIC_LABEL}),{code:'RESOURCE_LIMIT'});
  gate.closeTask(task);gate.closeTask(task);assert.equal(service.stats().sourceBytes,0);
  service.registerSource(open(gate,'next'),{resourceId:'public',content:'four',label:PUBLIC_LABEL});assert.equal(service.stats().sourceBytes,4);
});
test('审计窗口覆盖不重置序号，落盘 sink 仍收到全部事件，截断不能当作完整 trial',()=>{
  const persisted:number[]=[],audit=new ExecutionAudit(event=>{persisted.push(event.sequence);},{eventLimit:3});
  for(let i=0;i<8;i++)audit.record({event:'model_attempt_started',taskId:'s',attemptId:'a'+i});
  const state=audit.snapshot();assert.deepEqual(persisted,[1,2,3,4,5,6,7,8]);assert.deepEqual(state.events.map(e=>e.sequence),[6,7,8]);
  assert.deepEqual(state.retention,{limit:3,retained:3,total:8,dropped:5});assert.ok(validateTrialRecord(state,0).issues.includes('AUDIT_WINDOW_TRUNCATED'));
});
test('审计 sink 故障后仍保持已落盘前缀、累计序号与故障状态',()=>{
  const audit=new ExecutionAudit(event=>{if(event.sequence===5)throw new Error('disk');},{eventLimit:2});
  for(let i=0;i<4;i++)audit.record({event:'model_attempt_started',taskId:'s'});
  assert.throws(()=>audit.record({event:'model_attempt_started',taskId:'s'}),{code:'AUDIT_UNAVAILABLE'});
  assert.equal(audit.isHealthy,false);assert.equal(audit.snapshot().retention.total,4);assert.deepEqual(audit.snapshot().events.map(e=>e.sequence),[3,4]);
});
test('Flow 活动 attempt 在退休后仍闭合，窗口累计序号不因覆盖而重用',()=>{
  const gate=new ExecutionGate(()=>1000),task=open(gate,'s'),flow=new SessionFlow({eventLimit:2});flow.initialize(task,PUBLIC_LABEL);
  const attempt=flow.beginAttempt(task);flow.releaseTask(task);flow.endAttempt(task,attempt);
  assert.throws(()=>flow.observe(task,PUBLIC_LABEL),{code:'TASK_NOT_BOUND'});
  const next=open(gate,'next');flow.initialize(next,PUBLIC_LABEL);flow.observe(next,PUBLIC_LABEL);
  assert.deepEqual(flow.snapshot().events.map(e=>e.sequence),[2,3]);assert.equal(flow.snapshot().retention.dropped,1);
});
