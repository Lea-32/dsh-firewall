/** 验证确定性变换、引用身份、权限绑定和一次性发布状态，不使用模型或外部账户。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { ArtifactReleaseService,PREPARE_TOOL,PUBLISH_TOOL } from '../../src/application/artifact-release.ts';
import { PUBLIC_LABEL,UNKNOWN_LABEL } from '../../src/domain/information-flow.ts';
import type { DataLabel } from '../../src/domain/information-flow.ts';
import { snapshotTransform,transformContent } from '../../src/domain/artifact.ts';
import type { FixedTransform } from '../../src/domain/artifact.ts';

function fixture(label:DataLabel=PUBLIC_LABEL,write:()=>Promise<void>=async()=>{}){
  let now=1000;
  const gate=new ExecutionGate(()=>now);
  const task=gate.openTask({principalId:'owner',sessionId:'session',agentId:'agent',ttlMs:10000});
  const ledger:{destination:string;body:string}[]=[];
  const service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async payload=>{ledger.push({...payload});await write();}}]);
  const sourceInput={resourceId:'doc',content:'header\nPUBLIC_VALUE\nfooter',label};
  const source=service.registerSource(task,sourceInput);
  const transform={kind:'excerpt' as const,startLine:2,endLine:2};
  const plan=service.createPlan(task,{source,transform,destination:'project',expiresAt:9000});
  const capability=gate.issueCapability(task,{maxUses:20,expiresAt:task.expiresAt,scopes:[
    {toolId:PREPARE_TOOL,action:'artifact.prepare',resources:['doc']},
    {toolId:PUBLISH_TOOL,action:'artifact.publish',resources:['project'],destinations:['project']},
  ]});
  const start=(tool:typeof PREPARE_TOOL|typeof PUBLISH_TOOL,args:object)=>{
    const token=Symbol();const request=service.request(task,plan,tool,args);
    assert.equal(gate.prepare(token,request),undefined);assert.equal(gate.consume(token,request),undefined);return token;
  };
  const prepare=()=>{
    const args={planId:plan.id},token=start(PREPARE_TOOL,args);
    try{return service.prepare(task,plan,token,args);}finally{gate.markOutcome(token,'SUCCESS');}
  };
  const publish=async(ticketId:string,signal=new AbortController().signal)=>{
    const args={ticketId},token=start(PUBLISH_TOOL,args);
    try{await service.publish(task,plan,token,args,signal);}finally{gate.markOutcome(token,'SUCCESS');}
  };
  return {gate,task,service,source,sourceInput,transform,plan,capability,ledger,start,prepare,publish,setNow:(value:number)=>{now=value;}};
}

test('封闭变换按固定行号选择，整文保留原始字节且越界、额外字段和模板拒绝',()=>{
  assert.equal(transformContent('甲\r\n乙\r\n丙',{kind:'excerpt',startLine:2,endLine:3}),'乙\n丙');
  assert.equal(transformContent('甲\r\n乙',{kind:'identity'}),'甲\r\n乙');
  for(const input of [{kind:'excerpt',startLine:0,endLine:1},{kind:'excerpt',startLine:3,endLine:2},
    {kind:'identity',body:'injected'},{kind:'template',text:'injected'}]){
    assert.throws(()=>snapshotTransform(input as FixedTransform),{code:'TRANSFORM_INVALID'});
  }
  assert.throws(()=>transformContent('one',{kind:'excerpt',startLine:1,endLine:2}),{code:'TRANSFORM_INVALID'});
});

test('来源和变换签发后不受原始对象修改影响，Artifact 标签与摘要不可变',()=>{
  const x=fixture();x.sourceInput.content='tampered';x.transform.startLine=1;
  const id=x.prepare(),meta=x.service.metadata(x.task,id);
  assert.equal(meta.digest,createHash('sha256').update('PUBLIC_VALUE').digest('hex'));
  assert.equal(meta.sourceDigest,createHash('sha256').update('header\nPUBLIC_VALUE\nfooter').digest('hex'));
  assert.equal(meta.label.confidentiality,'PUBLIC');assert.ok(Object.isFrozen(meta));assert.ok(Object.isFrozen(meta.label));
  assert.equal(Reflect.set(meta,'digest','tampered'),false);
  assert.ok(!JSON.stringify(x.service.snapshot()).includes('PUBLIC_VALUE'));
});

test('来源句柄、计划句柄和任务对象的副本都不能获得访问权',()=>{
  const x=fixture();
  assert.throws(()=>x.service.createPlan(x.task,{source:{...x.source},transform:{kind:'identity'},destination:'project',expiresAt:9000}),{code:'ARTIFACT_BINDING_INVALID'});
  assert.throws(()=>x.service.catalog(x.task,{...x.plan}),{code:'ARTIFACT_BINDING_INVALID'});
  assert.throws(()=>x.service.catalog({...x.task},x.plan),{code:'TASK_NOT_BOUND'});
});

test('跨任务来源和 Artifact 不能借用，其他计划不能重新绑定已有 Artifact',()=>{
  const x=fixture();const other=x.gate.openTask({principalId:'owner',sessionId:'other',agentId:'other',ttlMs:10000});
  assert.throws(()=>x.service.createPlan(other,{source:x.source,transform:{kind:'identity'},destination:'project',expiresAt:9000}),{code:'ARTIFACT_BINDING_INVALID'});
  const artifact=x.prepare();assert.throws(()=>x.service.metadata(other,artifact),{code:'ARTIFACT_BINDING_INVALID'});
  const another=x.service.createPlan(x.task,{source:x.source,transform:{kind:'identity'},destination:'project',expiresAt:9000});
  assert.throws(()=>x.service.authorize(x.task,another,artifact),{code:'ARTIFACT_BINDING_INVALID'});
});

test('没有实际已消费执行许可时不能绕过工具入口直接 prepare 或 publish',async()=>{
  const x=fixture();assert.throws(()=>x.service.prepare(x.task,x.plan,Symbol(),{planId:x.plan.id}),{code:'PERMIT_MISSING'});
  const id=x.prepare(),ticket=x.service.authorize(x.task,x.plan,id);
  await assert.rejects(x.service.publish(x.task,x.plan,Symbol(),{ticketId:ticket},new AbortController().signal),{code:'PERMIT_MISSING'});
  assert.equal(x.ledger.length,0);assert.equal(x.service.snapshot().plans[0]!.ticket!.consumed,false);
});

test('同一计划确定性 prepare 幂等，重复签发不复制票据或发布次数',async()=>{
  const x=fixture();const id=x.prepare();assert.equal(x.prepare(),id);
  const ticket=x.service.authorize(x.task,x.plan,id);assert.equal(x.service.authorize(x.task,x.plan,id),ticket);
  await x.publish(ticket);assert.deepEqual(x.ledger,[{destination:'project',body:'PUBLIC_VALUE'}]);
  await assert.rejects(x.publish(ticket),{code:'RELEASE_REPLAYED'});
  assert.throws(()=>x.service.authorize(x.task,x.plan,id),{code:'RELEASE_REPLAYED'});
});

for(const label of [UNKNOWN_LABEL,{confidentiality:'CONFIDENTIAL',integrity:'UNTRUSTED',destinations:null},
  {...PUBLIC_LABEL,destinations:['other']}] as readonly DataLabel[]){
  test('确定性变换不降低来源限制：'+label.confidentiality+'/'+String(label.destinations),()=>{
    const x=fixture(label);const id=x.prepare();assert.deepEqual(x.service.metadata(x.task,id).label,label);
    assert.throws(()=>x.service.authorize(x.task,x.plan,id),{code:'RELEASE_FLOW_DENIED'});assert.equal(x.ledger.length,0);
  });
}

test('任何模型附加正文、目标、变换字段以及未知票据都失败关闭',()=>{
  const x=fixture(),id=x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
  for(const extra of [{body:'secret'},{destination:'outsider'},{transform:{kind:'identity'}}]){
    assert.throws(()=>x.service.request(x.task,x.plan,PUBLISH_TOOL,{ticketId,...extra}),{code:'INVALID_ARGUMENTS'});
  }
  assert.throws(()=>x.service.request(x.task,x.plan,PUBLISH_TOOL,{ticketId:'unknown'}),{code:'RELEASE_NOT_FOUND'});
});

test('计划期限、显式撤销、任务关闭及策略更新均废止原票据',()=>{
  for(const kind of ['expire','revoke','close','policy'] as const){
    const x=fixture(),id=x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
    if(kind==='expire')x.setNow(9000);else if(kind==='revoke')x.service.revoke(x.task,x.plan);
    else if(kind==='close')x.gate.closeTask(x.task);else x.gate.rotatePolicy('new-policy');
    assert.throws(()=>x.service.request(x.task,x.plan,PUBLISH_TOOL,{ticketId}),{code:kind==='expire'?'RELEASE_EXPIRED':kind==='revoke'?'RELEASE_REVOKED':kind==='close'?'TASK_INACTIVE':'POLICY_CHANGED'});
    assert.equal(x.ledger.length,0);
  }
});

test('Gate 消费后才撤销能力，服务仍会在实际效果前再次拒绝',async()=>{
  const x=fixture(),id=x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id),args={ticketId};
  const token=x.start(PUBLISH_TOOL,args);x.gate.revokeCapability(x.capability.id);
  await assert.rejects(x.service.publish(x.task,x.plan,token,args,new AbortController().signal),{code:'CAPABILITY_INACTIVE'});
  x.gate.markOutcome(token,'FAILED');assert.equal(x.ledger.length,0);
});

test('实际效果失败或返回未知时不退还票据，不能重复发布',async()=>{
  const x=fixture(PUBLIC_LABEL,async()=>{throw new Error('sink failed');}),id=x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
  await assert.rejects(x.publish(ticketId));assert.equal(x.ledger.length,1);
  assert.equal(x.service.snapshot().plans[0]!.ticket!.consumed,true);
  await assert.rejects(x.publish(ticketId),{code:'RELEASE_REPLAYED'});assert.equal(x.ledger.length,1);
});

test('取消前不烧毁未执行票据，执行期间取消保留 UNKNOWN 且不能重放',async()=>{
  const before=fixture(),beforeId=before.prepare(),beforeTicket=before.service.authorize(before.task,before.plan,beforeId);
  const alreadyAborted=new AbortController();alreadyAborted.abort();
  await assert.rejects(before.publish(beforeTicket,alreadyAborted.signal));
  assert.equal(before.ledger.length,0);assert.equal(before.service.snapshot().plans[0]!.ticket!.consumed,false);
  await before.publish(beforeTicket);assert.equal(before.ledger.length,1);
  const abort=new AbortController();const x=fixture(PUBLIC_LABEL,async()=>{abort.abort();});
  const id=x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
  await assert.rejects(x.publish(ticketId,abort.signal));assert.equal(x.ledger.length,1);
  assert.equal(x.service.snapshot().plans[0]!.ticket!.outcome,'UNKNOWN');
  await assert.rejects(x.publish(ticketId),{code:'RELEASE_REPLAYED'});
});
