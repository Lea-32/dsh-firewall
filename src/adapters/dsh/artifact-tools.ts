/** 计划专属工具：固定目录和闭包，不提供任意正文、目标、变换或动态去密入口。 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { TaskContext } from '../../domain/authorization.ts';
import type { ReleasePlanHandle } from '../../domain/artifact.ts';
import { PUBLIC_LABEL } from '../../domain/information-flow.ts';
import { ARTIFACT_SCHEMA, PREPARE_TOOL, PUBLISH_TOOL } from '../../application/artifact-release.ts';
import type { ArtifactReleaseService } from '../../application/artifact-release.ts';
import type { GovernedToolRegistration } from './firewall.ts';

export function createArtifactTools(service:ArtifactReleaseService,task:TaskContext,plan:ReleasePlanHandle):readonly GovernedToolRegistration[] {
  const catalog=service.catalog(task,plan);
  const resource=(tool:typeof PREPARE_TOOL|typeof PUBLISH_TOOL,args:unknown)=>{
    const request=service.request(task,plan,tool,args);
    return {resourceIds:request.resourceIds,...request.destinationId===undefined?{}:{destinationId:request.destinationId}};
  };
  return [
    {definition:defineTool({name:PREPARE_TOOL,description:'Prepare the artifact specified by a trusted fixed plan.',
      parameters:{planId:{type:'string',required:true}},output:{schema:{type:'object',additionalProperties:false,
        properties:{artifactId:{type:'string',required:true}}},render:()=>[{type:'text',text:'Fixed artifact prepared.'}]},
      async execute(args,exec){return {artifactId:service.prepare(task,plan,exec.token,args)};}}),
      descriptor:{action:'artifact.prepare',effect:'READ',schemaVersion:ARTIFACT_SCHEMA,sourceLabel:catalog.label,
        extract:args=>resource(PREPARE_TOOL,args)}},
    {definition:defineTool({name:PUBLISH_TOOL,description:'Consume a one-use fixed release ticket; content and destination are held by the trusted host.',
      parameters:{ticketId:{type:'string',required:true}},output:{schema:{type:'boolean'},render:()=>[{type:'text',text:'Fixed release recorded.'}]},
      async execute(args,exec){await service.publish(task,plan,exec.token,args,exec.signal);return true;}}),
      descriptor:{action:'artifact.publish',effect:'TRANSFER',schemaVersion:ARTIFACT_SCHEMA,sourceLabel:PUBLIC_LABEL,
        sink:{clearance:catalog.clearance},extract:args=>resource(PUBLISH_TOOL,args)}},
  ];
}
