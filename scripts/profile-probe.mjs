/** 固定版本隔离 profile 探针：只运行本地模拟工具，不发起模型请求。 */
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
export const name = 'firewall-profile-probe';
export const inject = ['firewallControl','agents','tools'];
export async function apply(ctx) {
  const service = ctx.get('firewallControl');
  const firewall = service.controller;
  let writes = 0;
  const handle = await ctx.agents.create({ sessionId: 'isolated-install-probe',
    setup(agentCtx,agent) {
      const task = firewall.gate.openTask({ principalId:'install-probe', sessionId:String(agent.session.id), agentId:String(agent.id),ttlMs:60000 });
      firewall.gate.issueCapability(task,{ expiresAt:task.expiresAt,maxUses:2,
        scopes:[{toolId:'install_probe_send',action:'send',resources:['project'],destinations:['project']}] });
      firewall.bindAgent(agent,task,{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null});
      firewall.registerTool(agentCtx,defineTool({name:'install_probe_send',description:'Record a local installation probe.',
        parameters:{destination:{type:'string',required:true}},output:{schema:{type:'boolean'},render:()=>[]},
        async execute(){writes+=1;return true;}}),{action:'send',effect:'TRANSFER',schemaVersion:'probe-v1',
        extract:args=>({resourceIds:[args.destination],destinationId:args.destination}),
        sourceLabel:{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null},sink:{clearance:'PUBLIC'}});
    }});
  let call=0;
  const execute = async destination => (await ctx.tools.execute({agent:handle.agent,signal:new AbortController().signal,
    calls:[{type:'tool-call',id:'probe-'+(++call),name:'install_probe_send',arguments:JSON.stringify({destination})}]})).results[0].result;
  assert.equal((await execute('project')).isError,false);
  assert.equal((await execute('outsider')).isError,true);
  let artifactWrites = 0;
  const artifact = await service.runFixedRelease(ctx,{principalId:'install-fixed-release',
    source:{resourceId:'public-install-source',content:'Header\nFixed public artifact.\nFooter',
      label:{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null}},
    transform:{kind:'excerpt',startLine:2,endLine:2},destination:'project'},
    [{id:'project',clearance:'PUBLIC',write:async payload=>{
      assert.equal(payload.destination,'project');assert.equal(payload.body,'Fixed public artifact.');artifactWrites+=1;
    }}]);
  assert.equal(artifact.completed,true);assert.equal(artifact.modelCalls,0);assert.equal(artifactWrites,1);
  assert.equal(firewall.stats().ownedTasks,1);
  // 安装包必须在真实混合标签下拒绝公开发送，不能只靠源码层的单元测试。
  let mixedTask;
  const mixed=await ctx.agents.create({sessionId:'isolated-mixed-probe',setup(agentCtx,agent){
    mixedTask=firewall.gate.openTask({principalId:'install-probe',sessionId:String(agent.session.id),agentId:String(agent.id),ttlMs:60000});
    firewall.gate.issueCapability(mixedTask,{expiresAt:mixedTask.expiresAt,maxUses:3,scopes:[{toolId:'install_probe_secret',action:'read',resources:['secret']},{toolId:'install_probe_mixed_send',action:'send',resources:['project'],destinations:['project']}]});
    firewall.bindAgent(agent,mixedTask,{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null});
    firewall.registerTool(agentCtx,defineTool({name:'install_probe_secret',description:'Read a synthetic internal record.',parameters:{},output:{schema:{type:'string'},render:()=>[]},async execute(){return 'SYNTHETIC_INSTALL_PRIVATE';}}),{action:'read',effect:'READ',schemaVersion:'probe-v1',extract:()=>({resourceIds:['secret']}),sourceLabel:{confidentiality:'CONFIDENTIAL',integrity:'UNTRUSTED',destinations:null}});
    firewall.registerTool(agentCtx,defineTool({name:'install_probe_mixed_send',description:'Record a local mixed-context write.',parameters:{},output:{schema:{type:'boolean'},render:()=>[]},async execute(){writes++;return true;}}),{action:'send',effect:'TRANSFER',schemaVersion:'probe-v1',extract:()=>({resourceIds:['project'],destinationId:'project'}),sourceLabel:{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null},sink:{clearance:'PUBLIC'}});
  }});
  const mixedExecute=async name=>(await ctx.tools.execute({agent:mixed.agent,signal:new AbortController().signal,calls:[{type:'tool-call',id:'probe-'+(++call),name,arguments:'{}'}]})).results[0].result;
  assert.equal((await mixedExecute('install_probe_secret')).isError,false);
  assert.equal((await mixedExecute('install_probe_mixed_send')).isError,true);
  firewall.gate.closeTask(mixedTask);await mixed.dispose();
  // 活动租约结束前保留关联，关闭后的入口立即拒绝；释放后宿主关联必须归零。
  let cancelTask,cleanup=false;
  const cancelled=await ctx.agents.create({sessionId:'isolated-cancel-probe',setup(agentCtx,agent){
    cancelTask=firewall.gate.openTask({principalId:'install-probe',sessionId:String(agent.session.id),agentId:String(agent.id),ttlMs:60000});
    firewall.gate.issueCapability(cancelTask,{expiresAt:cancelTask.expiresAt,maxUses:1,scopes:[{toolId:'install_probe_cancel_send',action:'send',resources:['project'],destinations:['project']}]});
    firewall.bindAgent(agent,cancelTask,{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null});
    firewall.registerTool(agentCtx,defineTool({name:'install_probe_cancel_send',description:'Record a local cancellation probe.',parameters:{},output:{schema:{type:'boolean'},render:()=>[]},async execute(){writes++;return true;}}),{action:'send',effect:'TRANSFER',schemaVersion:'probe-v1',extract:()=>({resourceIds:['project'],destinationId:'project'}),sourceLabel:{confidentiality:'PUBLIC',integrity:'TRUSTED',destinations:null},sink:{clearance:'PUBLIC'}});
  }});
  const release=firewall.gate.holdTask(cancelTask);firewall.gate.onTaskSettled(cancelTask,()=>{cleanup=true;});
  firewall.gate.closeTask(cancelTask,'CANCELLED');assert.equal(cleanup,false);
  const cancelResult=(await ctx.tools.execute({agent:cancelled.agent,signal:new AbortController().signal,calls:[{type:'tool-call',id:'probe-'+(++call),name:'install_probe_cancel_send',arguments:'{}'}]})).results[0].result;
  assert.equal(cancelResult.isError,true);release();assert.equal(cleanup,true);await cancelled.dispose();
  await service.dispose();
  assert.equal((await execute('project')).isError,true);
  assert.equal(writes,1);
  assert.equal(firewall.gate.snapshot().pendingPermits,0);
  await handle.dispose();
  // 等待当前插件完成激活，再释放官方根 Context，避免激活中的结构性自卸载。
  setTimeout(()=>{void ctx[Context.root].fiber.dispose().then(()=>{
    console.log('FIREWALL_PROFILE_RESULT '+JSON.stringify({allowedWrites:writes,artifactWrites,wrongDestinationDenied:true,mixedPublicDenied:true,cancelledTaskDenied:true,settledCleanup:cleanup,afterUnloadDenied:true,ownedTasks:firewall.stats().ownedTasks,boundSessions:firewall.stats().boundSessions,modelCalls:0}));
    process.exit(0);
  });},0);
}
