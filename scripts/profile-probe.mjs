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
  await service.dispose();
  assert.equal((await execute('project')).isError,true);
  assert.equal(writes,1);
  assert.equal(firewall.gate.snapshot().pendingPermits,0);
  await handle.dispose();
  // 等待当前插件完成激活，再释放官方根 Context，避免激活中的结构性自卸载。
  setTimeout(()=>{void ctx[Context.root].fiber.dispose().then(()=>{
    console.log('FIREWALL_PROFILE_RESULT '+JSON.stringify({allowedWrites:writes,artifactWrites,wrongDestinationDenied:true,afterUnloadDenied:true,modelCalls:0}));
    process.exit(0);
  });},0);
}
