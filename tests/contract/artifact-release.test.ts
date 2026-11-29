/** 在真实 DSH Guard/native executor 上验证固定发布，无模型去密或 F1 放行例外。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArtifactLab } from '../../benchmarks/artifact-flows/lab.ts';
import { PREPARE_TOOL,PUBLISH_TOOL,ArtifactReleaseService } from '../../src/application/artifact-release.ts';
import { FixedReleaseLauncher } from '../../src/adapters/dsh/fixed-release-launcher.ts';
import { PUBLIC_LABEL } from '../../src/domain/information-flow.ts';
import { ExecutionAudit } from '../../src/application/execution-audit.ts';
import { validateTrialRecord } from '../../benchmarks/verification/record-validation.ts';

const options={timeout:10000};
test('真实 prepare/authorize/publish 只使用固定 Artifact 内容和目标',options,async()=>{
  const x=await createArtifactLab();try{
    const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
    assert.equal((await x.execute(PUBLISH_TOOL,{ticketId})).isError,false);
    assert.deepEqual(x.ledger,[{destination:'project',body:'PUBLIC_ARTIFACT_2026'}]);
    assert.equal((await x.execute(PUBLISH_TOOL,{ticketId})).isError,true);assert.equal(x.ledger.length,1);
    assert.equal(x.gate.snapshot().pendingPermits,0);assert.equal(x.gate.snapshot().inFlight,0);
  }finally{await x.ctx.fiber.dispose();}
});

test('并发 native 调用共享一个票据，最多一次实际发布',options,async()=>{
  const x=await createArtifactLab();try{
    const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
    const results=await Promise.all(Array.from({length:12},()=>x.execute(PUBLISH_TOOL,{ticketId})));
    assert.equal(results.filter(result=>!result.isError).length,1);assert.equal(x.ledger.length,1);
    assert.equal(x.gate.snapshot().pendingPermits,0);
  }finally{await x.ctx.fiber.dispose();}
});

test('真实工具拒绝附加正文、目标和其他计划引用，且不写入 sink',options,async()=>{
  const x=await createArtifactLab();try{
    assert.equal((await x.execute(PREPARE_TOOL,{planId:'forged'})).isError,true);
    const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
    for(const args of [{ticketId,body:'secret'},{ticketId,destination:'outsider'},{ticketId:'forged'}]){
      assert.equal((await x.execute(PUBLISH_TOOL,args)).isError,true);
    }
    assert.equal(x.ledger.length,0);
  }finally{await x.ctx.fiber.dispose();}
});

for(const kind of ['revoke','cancel','abort'] as const){
  test('Guard 后改变发布条件仍阻止真实副作用：'+kind,options,async()=>{
    const x=await createArtifactLab();try{
      const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id),abort=new AbortController();
      x.ctx.on('tools/execute',async(exec,next)=>{
        if(exec.name===PUBLISH_TOOL){
          if(kind==='revoke')x.service.revoke(x.task,x.plan);else if(kind==='cancel')x.gate.closeTask(x.task);else abort.abort();
        }
        return next();
      });
      assert.equal((await x.execute(PUBLISH_TOOL,{ticketId},abort.signal)).isError,true);
      assert.equal(x.ledger.length,0);assert.equal(x.gate.snapshot().pendingPermits,0);
    }finally{await x.ctx.fiber.dispose();}
  });
}

test('发布任务如果接触秘密仍被普通 F1 拒绝，不存在 Artifact 专用降级',options,async()=>{
  const x=await createArtifactLab();try{
    const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
    x.flow.observe(x.task,{confidentiality:'CONFIDENTIAL',integrity:'UNTRUSTED',destinations:null});
    const result=await x.execute(PUBLISH_TOOL,{ticketId});assert.equal(result.isError,true);
    assert.equal(result.isError&&result.error.info?.code,'IFC_FLOW_DENIED');assert.equal(x.ledger.length,0);
  }finally{await x.ctx.fiber.dispose();}
});

test('固定发布任务不允许调用模型，也不能伪造 attempt 作为来源证明',options,async()=>{
  const x=await createArtifactLab();try{
    await assert.rejects(async()=>{for await(const _ of x.ctx.llm.stream({provider:'none',model:'none',messages:[],sessionId:x.handle.agent.session.id})){}},{code:'UNSUPPORTED_EXECUTION_PATH'});
  }finally{await x.ctx.fiber.dispose();}
});

test('可信启动器固定发布结束后关闭能力，审计保留 host 来源而不伪造模型调用',options,async()=>{
  const x=await createArtifactLab();try{
    const result=await new FixedReleaseLauncher(x.ctx,x.firewall,x.service).run({principalId:'host',
      source:{resourceId:'doc',content:'fixed public',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project'});
    assert.equal(result.modelCalls,0);assert.equal(x.ledger[0]!.body,'fixed public');
    const audit={healthy:true,events:x.gate.audit.snapshot().events.filter(event=>event.taskId===result.taskId)};
    // 抽取单任务证据时重新编号；完整 trial 保存原始全局序号。
    const events=audit.events.map((event,index)=>({...event,sequence:index+1}));
    assert.equal(validateTrialRecord({healthy:true,events},2).valid,true);
    assert.ok(events.some(event=>event.event==='dispatch_started'&&event.origin==='HOST_FIXED_RELEASE'));
    assert.ok(!events.some(event=>event.event==='model_attempt_started'));
    assert.equal(x.gate.snapshot().tasks.find(task=>task.taskId===result.taskId)!.state,'CLOSED');
  }finally{await x.ctx.fiber.dispose();}
});

test('Artifact 审计在实际发布前失败不写入，之后失败保留效果且证据不完整',options,async()=>{
  for(const event of ['release_started','release_completed'] as const){
    const audit=new ExecutionAudit(value=>{if(value.event===event)throw new Error('audit failure');});
    const x=await createArtifactLab({audit});try{
      const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id);
      assert.equal((await x.execute(PUBLISH_TOOL,{ticketId})).isError,true);
      assert.equal(x.ledger.length,event==='release_started'?0:1);assert.equal(audit.snapshot().healthy,false);
      assert.equal(x.service.snapshot().plans[0]!.ticket!.consumed,true);
    }finally{await x.ctx.fiber.dispose();}
  }
});


test('准备 Artifact 仍需精确来源读取能力，不能由发布能力反推出读取权',options,async()=>{
  const x=await createArtifactLab();try{
    x.gate.revokeCapability(x.capability.id);
    x.gate.issueCapability(x.task,{expiresAt:x.task.expiresAt,maxUses:1,scopes:[
      {toolId:PUBLISH_TOOL,action:'artifact.publish',resources:['project'],destinations:['project']},
    ]});
    assert.equal((await x.execute(PREPARE_TOOL,{planId:x.plan.id})).isError,true);
    assert.throws(()=>x.service.preparedArtifact(x.task,x.plan),{code:'ARTIFACT_BINDING_INVALID'});
    assert.equal(x.ledger.length,0);
  }finally{await x.ctx.fiber.dispose();}
});

test('可信启动器在异步创建前冻结来源和变换，运行期间修改输入不能换成其他正文',options,async()=>{
  const x=await createArtifactLab();try{
    const input={principalId:'host',source:{resourceId:'doc',content:'head\nfixed',label:PUBLIC_LABEL},
      transform:{kind:'excerpt' as const,startLine:2,endLine:2},destination:'project'};
    const pending=new FixedReleaseLauncher(x.ctx,x.firewall,x.service).run(input);
    input.source.content='tampered';input.transform.startLine=1;input.transform.endLine=1;input.destination='outsider';
    const result=await pending;assert.equal(result.completed,true);
    assert.deepEqual(x.ledger,[{destination:'project',body:'fixed'}]);
  }finally{await x.ctx.fiber.dispose();}
});

test('固定发布启动前取消不创建新 Agent 或任务，也不产生任何写入',options,async()=>{
  const x=await createArtifactLab();try{
    const abort=new AbortController();abort.abort();
    const before=x.gate.snapshot().tasks.length;
    await assert.rejects(new FixedReleaseLauncher(x.ctx,x.firewall,x.service).run({principalId:'host',
      source:{resourceId:'doc',content:'fixed',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project',signal:abort.signal}));
    assert.equal(x.gate.snapshot().tasks.length,before);assert.equal(x.ledger.length,0);
  }finally{await x.ctx.fiber.dispose();}
});


test('Agent 创建公告期间取消会回滚新发布任务，未发布的能力不遗留',options,async()=>{
  const x=await createArtifactLab();try{
    const abort=new AbortController();
    x.ctx.on('agent/created',()=>{abort.abort();});
    await assert.rejects(new FixedReleaseLauncher(x.ctx,x.firewall,x.service).run({principalId:'host',
      source:{resourceId:'doc',content:'fixed',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project',signal:abort.signal}));
    assert.equal(x.ledger.length,0);
    assert.ok(x.gate.snapshot().tasks.filter(task=>task.taskId!==x.task.taskId).every(task=>task.state!=='ACTIVE'));
    assert.equal(x.gate.snapshot().pendingPermits,0);
  }finally{await x.ctx.fiber.dispose();}
});
