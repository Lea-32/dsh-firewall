/** 真实 native executor 验证关闭期间的效果回执、一次性票据与共享宿主释放。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArtifactLab } from '../../benchmarks/artifact-flows/lab.ts';
import { PUBLISH_TOOL,ArtifactReleaseService } from '../../src/application/artifact-release.ts';
import { FixedReleaseLauncher } from '../../src/adapters/dsh/fixed-release-launcher.ts';
import { createDshRuntime } from '../../src/adapters/dsh/runtime.ts';
import { DshFirewall } from '../../src/adapters/dsh/firewall.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { SessionFlow } from '../../src/application/session-flow.ts';
import { PUBLIC_LABEL } from '../../src/domain/information-flow.ts';
test('sink 在途时关闭任务仍保留内容，实际结果和最终通知写完后释放且不能重放',{timeout:10000},async()=>{
  let enter!:()=>void,finish!:()=>void;
  const started=new Promise<void>(r=>{enter=r;}),done=new Promise<void>(r=>{finish=r;});
  const x=await createArtifactLab({write:async()=>{enter();await done;}});try{
    const id=await x.prepare(),ticketId=x.service.authorize(x.task,x.plan,id),pending=x.execute(PUBLISH_TOOL,{ticketId});await started;
    x.gate.closeTask(x.task);x.gate.collect();x.service.collect();
    assert.equal(x.service.stats().artifacts,1);assert.equal(x.service.stats().tickets,1);assert.equal(x.gate.snapshot().inFlight,1);
    finish();assert.equal((await pending).isError,false);assert.equal(x.service.stats().sources,0);assert.equal(x.service.stats().plans,0);
    assert.equal(x.firewall.stats().ownedTasks,0);assert.equal(x.firewall.stats().boundSessions,0);
    const events=x.gate.audit.snapshot().events,release=events.find(e=>e.event==='release_started')!;
    assert.ok(events.some(e=>e.event==='release_completed'&&e.executionId===release.executionId));
    assert.ok(events.some(e=>e.event==='pipeline_result'&&e.executionId===release.executionId));
    assert.equal((await x.execute(PUBLISH_TOOL,{ticketId})).isError,true);assert.equal(x.ledger.length,1);
  }finally{finish();await x.ctx.fiber.dispose();}
});
test('重复原生固定发布共享 Gate/Artifact，清理后仍保留连续完整审计与有界任务历史',{timeout:15000},async()=>{
  const ctx=await createDshRuntime(),gate=new ExecutionGate(undefined,{retainedTasks:4}),firewall=new DshFirewall(gate,new SessionFlow());
  let writes=0;const service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async()=>{writes++;}}]);
  try{await ctx.plugin(firewall.plugin);const launcher=new FixedReleaseLauncher(ctx,firewall,service);
    for(let i=0;i<32;i++)await launcher.run({principalId:'owner',source:{resourceId:'public',content:'synthetic',label:PUBLIC_LABEL},transform:{kind:'identity'},destination:'project'});
    assert.equal(writes,32);assert.equal(service.stats().owners,0);assert.equal(service.stats().sources,0);assert.equal(firewall.stats().ownedTasks,0);
    assert.equal(gate.snapshot().tasks.length,4);assert.equal(gate.snapshot().capabilities.length,4);
    const audit=gate.audit.snapshot();assert.equal(audit.retention.dropped,0);assert.ok(audit.events.some(e=>e.event==='fixed_release_completed'));
    assert.equal(audit.events.filter(e=>e.event==='model_attempt_started').length,0);
  }finally{await ctx.fiber.dispose();}
});
