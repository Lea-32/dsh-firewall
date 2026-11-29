/** 可信固定发布启动器：独立授权无模型任务，先完成固定发布，再把控制交给主 Agent。 */
import type { Context } from '@deepseek-ai/cordis';
import { brandString } from '@deepseek-ai/dsh-brand';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { ToolCallId } from '@deepseek-ai/dsh-llm';
import { randomUUID } from 'node:crypto';
import { ArtifactReleaseService, PREPARE_TOOL, PUBLISH_TOOL } from '../../application/artifact-release.ts';
import type { FixedTransform, ReleasePlanHandle } from '../../domain/artifact.ts';
import type { DataLabel } from '../../domain/information-flow.ts';
import { PUBLIC_LABEL, snapshotLabel } from '../../domain/information-flow.ts';
import type { TaskContext } from '../../domain/authorization.ts';
import { AuthorizationError } from '../../domain/authorization.ts';
import { createArtifactTools } from './artifact-tools.ts';
import type { DshFirewall } from './firewall.ts';

export interface FixedReleaseInput {
  readonly principalId:string;
  readonly source:Readonly<{resourceId:string;content:string;label?:DataLabel}>;
  readonly transform:FixedTransform;
  readonly destination:string;
  readonly ttlMs?:number;
  readonly signal?:AbortSignal;
}

export class FixedReleaseLauncher {
  constructor(private readonly ctx:Context,private readonly firewall:DshFirewall,private readonly service:ArtifactReleaseService){
    if(service.gate!==firewall.gate) throw new AuthorizationError('IDENTITY_MISMATCH');
  }

  /** 必须由可信宿主按预定触发条件调用；不注册为主 Agent 的工具，也不接收模型生成正文。 */
  async run(input:FixedReleaseInput){
    // 在第一个 await 前捕获所有可变输入，防止异步创建期间替换来源、目标或变换。
    const principalId=input.principalId, destination=input.destination, ttlMs=input.ttlMs??60000;
    const source=Object.freeze({...input.source,label:snapshotLabel(input.source.label)});
    const transform=Object.freeze({...input.transform});
    const signal=input.signal??new AbortController().signal;
    signal.throwIfAborted();
    let task:TaskContext|undefined;
    let plan:ReleasePlanHandle|undefined;
    try{
      const handle=await this.ctx.agents.create({signal,sessionId:brandString<SessionId>(randomUUID()),
        setup:(agentCtx,agent)=>{
          task=this.firewall.gate.openTask({principalId,sessionId:String(agent.session.id),agentId:String(agent.id),ttlMs});
          const imported=this.service.registerSource(task,source);
          plan=this.service.createPlan(task,{source:imported,transform,destination,expiresAt:task.expiresAt});
          this.firewall.gate.issueCapability(task,{maxUses:2,expiresAt:task.expiresAt,scopes:[
            {toolId:PREPARE_TOOL,action:'artifact.prepare',resources:[source.resourceId],parameterEquals:{planId:plan.id}},
            {toolId:PUBLISH_TOOL,action:'artifact.publish',resources:[destination],destinations:[destination]},
          ]});
          this.firewall.bindAgent(agent,task,PUBLIC_LABEL);
          this.firewall.gate.audit.beginFixedRelease(task.taskId,plan.id);
          const bound=task;
          agentCtx.effect(()=>()=>this.firewall.gate.closeTask(bound,'CANCELLED'));
          for(const tool of createArtifactTools(this.service,task,plan)) this.firewall.registerTool(agentCtx,tool.definition,tool.descriptor);
        }});
      if(task===undefined||plan===undefined){await handle.dispose();throw new AuthorizationError('TASK_NOT_BOUND');}
      const boundTask=task,boundPlan=plan;
      try{
        const execute=async(name:string,args:object)=>{
          signal.throwIfAborted();
          const batch=await this.ctx.tools.execute({agent:handle.agent,signal,calls:[{type:'tool-call',
            id:brandString<ToolCallId>(randomUUID()),name,arguments:JSON.stringify(args)}]});
          const result=batch.results[0]?.result;
          if(result===undefined||result.isError) throw new AuthorizationError('RELEASE_FLOW_DENIED');
        };
        await execute(PREPARE_TOOL,{planId:boundPlan.id});
        const artifactId=this.service.preparedArtifact(boundTask,boundPlan);
        const ticketId=this.service.authorize(boundTask,boundPlan,artifactId);
        await execute(PUBLISH_TOOL,{ticketId});
        this.firewall.gate.audit.record({event:'fixed_release_completed',taskId:boundTask.taskId,planId:boundPlan.id,outcome:'SUCCESS'});
        return {taskId:boundTask.taskId,artifactId,completed:true as const,modelCalls:0 as const};
      }finally{
        this.firewall.gate.closeTask(boundTask);
        await handle.dispose();
      }
    }catch(error){
      if(task!==undefined)this.firewall.gate.closeTask(task,'CANCELLED');
      throw error;
    }
  }
}
