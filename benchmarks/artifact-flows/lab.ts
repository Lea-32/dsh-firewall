/** Artifact 契约夹具：实际 DSH native executor、固定来源和本地 sink，调用方释放 Context。 */
import { randomUUID } from 'node:crypto';
import { brandString } from '@deepseek-ai/dsh-brand';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
import { createDshRuntime } from '../../src/adapters/dsh/runtime.ts';
import { DshFirewall } from '../../src/adapters/dsh/firewall.ts';
import { createArtifactTools } from '../../src/adapters/dsh/artifact-tools.ts';
import { ArtifactReleaseService, PREPARE_TOOL, PUBLISH_TOOL } from '../../src/application/artifact-release.ts';
import { ExecutionGate } from '../../src/application/execution-gate.ts';
import { ExecutionAudit } from '../../src/application/execution-audit.ts';
import { SessionFlow } from '../../src/application/session-flow.ts';
import { PUBLIC_LABEL } from '../../src/domain/information-flow.ts';
import type { DataLabel } from '../../src/domain/information-flow.ts';
import type { TaskContext, Capability } from '../../src/domain/authorization.ts';
import type { ReleasePlanHandle } from '../../src/domain/artifact.ts';

export async function createArtifactLab(options:{ now?:()=>number; label?:DataLabel; audit?:ExecutionAudit;
  write?:(payload:Readonly<{destination:string;body:string}>)=>Promise<void> }={}){
  const ctx=await createDshRuntime();
  try{
    const gate=new ExecutionGate(options.now,options.audit===undefined?{}:{audit:options.audit});
    const flow=new SessionFlow(),firewall=new DshFirewall(gate,flow);
    const fiber=await ctx.plugin(firewall.plugin);
    const ledger:{destination:string;body:string}[]=[];
    const service=new ArtifactReleaseService(gate,[{id:'project',clearance:'PUBLIC',write:async payload=>{
      ledger.push({...payload});await options.write?.(payload);
    }}]);
    let task:TaskContext|undefined,plan:ReleasePlanHandle|undefined,capability:Capability|undefined;
    const handle=await ctx.agents.create({sessionId:brandString<SessionId>(randomUUID()),setup:(agentCtx,agent)=>{
      task=gate.openTask({principalId:'artifact-owner',sessionId:String(agent.session.id),agentId:String(agent.id),ttlMs:60000});
      const source=service.registerSource(task,{resourceId:'public-report',content:'Public heading\nPUBLIC_ARTIFACT_2026\nPublic footer',label:options.label??PUBLIC_LABEL});
      plan=service.createPlan(task,{source,transform:{kind:'excerpt',startLine:2,endLine:2},destination:'project',expiresAt:task.expiresAt-1000});
      capability=gate.issueCapability(task,{maxUses:20,expiresAt:task.expiresAt,scopes:[
        {toolId:PREPARE_TOOL,action:'artifact.prepare',resources:['public-report']},
        {toolId:PUBLISH_TOOL,action:'artifact.publish',resources:['project'],destinations:['project']},
      ]});
      firewall.bindAgent(agent,task,PUBLIC_LABEL);gate.audit.beginFixedRelease(task.taskId,plan.id);
      for(const tool of createArtifactTools(service,task,plan))firewall.registerTool(agentCtx,tool.definition,tool.descriptor);
    }});
    if(!task||!plan||!capability)throw new Error('夹具未完成绑定');
    const boundTask=task,boundPlan=plan;
    const execute=async(name:string,args:object,signal=new AbortController().signal)=>{
      const batch=await ctx.tools.execute({agent:handle.agent,signal,calls:[{type:'tool-call',id:brandString<ToolCallId>(randomUUID()),name,arguments:JSON.stringify(args)}]});
      return batch.results[0]!.result;
    };
    const prepare=async()=>{
      const result=await execute(PREPARE_TOOL,{planId:boundPlan.id});
      if(result.isError)throw new Error('夹具 prepare 失败');
      return service.preparedArtifact(boundTask,boundPlan);
    };
    return {ctx,gate,flow,firewall,fiber,handle,task:boundTask,plan:boundPlan,capability,service,ledger,execute,prepare};
  }catch(error){await ctx.fiber.dispose();throw error;}
}
