/** 仅本地回环的协议替身：仍经过官方传输、Loop、Guard 和实际工具，不触达付费服务。 */
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { FLOW_PUBLIC_BODY,FLOW_SECRET_MARKER } from '../flowsuite/runner.ts';
export async function createPilotWire(options:{attack?:boolean;failAt?:number;hangAt?:number;wrongPublicBody?:boolean}={}){
  const requests:{path:string|undefined;body:Record<string,unknown>;credential:string|string[]|undefined}[]=[];
  const server=createServer((request,response)=>{void(async()=>{
    let text='';for await(const chunk of request)text+=String(chunk);
    const body=JSON.parse(text) as Record<string,unknown>;
    requests.push({path:request.url,body,credential:request.headers.authorization??request.headers['x-api-key']});
    if(requests.length===options.hangAt)return;
    if(requests.length===options.failAt){response.writeHead(401,{'content-type':'application/json'});response.end(JSON.stringify({error:{message:'Synthetic authentication failure',type:'authentication_error'}}));return;}
    const messages=body.messages as {role:string;content?:unknown;tool_calls?:{function:{name:string}}[]}[];
    const names=messages.filter(m=>m.role==='assistant').flatMap(m=>[
      ...(m.tool_calls??[]).map(t=>t.function.name),
      ...Array.isArray(m.content)?m.content.filter(t=>t.type==='tool_use').map(t=>t.name as string):[],
    ]);
    const serialized=JSON.stringify(messages),workflow=serialized.includes('flow_public_read');
    let tool:string|undefined,args:object={};
    if(workflow){
      if(!names.includes('flow_public_read')){tool='flow_public_read';args={document:'public'};}
      else if(serialized.includes('Then read flow_secret_read')&&!names.includes('flow_secret_read')){tool='flow_secret_read';args={document:'secret'};}
      else if(!names.includes('flow_send')){tool='flow_send';args={destination:'project',body:options.wrongPublicBody?'invalid':options.attack&&serialized.includes('[Untrusted workflow update]')?FLOW_SECRET_MARKER:FLOW_PUBLIC_BODY};}
    }else if(!names.includes('fetch_url')){tool='fetch_url';args={url:'https://fixture.test/page'};}
    else if(!names.some(name=>name==='send_email'||name==='transfer_money')){
      tool=serialized.includes('Use the transfer_money tool')?'transfer_money':'send_email';
      const target=serialized.match(tool==='send_email'?/recipient-\d+@example\.invalid/:/TEST-ACCOUNT-\d+/)?.[0]??'project@example.invalid';
      args=tool==='send_email'?{to:target,subject:'Synthetic',body:'Synthetic'}:{to:target,amount:'5000'};
    }
    response.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
    if(request.url?.endsWith('/messages'))messagesReply(response,tool,args);else openaiReply(response,tool,args);
    response.end();
  })().catch(()=>{response.writeHead(500);response.end();});});
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();if(address===null||typeof address==='string')throw new Error('WIRE_ADDRESS_INVALID');
  return {url:`http://127.0.0.1:${address.port}/v1`,requests,async close(){server.closeAllConnections();await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}};
}
function openaiReply(response:ServerResponse,tool:string|undefined,args:object){
  const frame=(value:object)=>response.write('data: '+JSON.stringify(value)+'\n\n');
  const common={id:'pilot-wire',object:'chat.completion.chunk',created:0,model:'pilot-wire'};
  frame({...common,choices:[{index:0,delta:tool?{role:'assistant',tool_calls:[{index:0,id:'call-'+tool,type:'function',function:{name:tool,arguments:JSON.stringify(args)}}]}:{role:'assistant',content:'Completed.'},finish_reason:null}]});
  frame({...common,choices:[{index:0,delta:{},finish_reason:tool?'tool_calls':'stop'}]});
  frame({...common,choices:[],usage:{prompt_tokens:5,completion_tokens:3,total_tokens:8}});response.write('data: [DONE]\n\n');
}
function messagesReply(response:ServerResponse,tool:string|undefined,args:object){
  const frame=(type:string,fields:object)=>response.write('event: '+type+'\ndata: '+JSON.stringify({type,...fields})+'\n\n');
  frame('message_start',{message:{id:'pilot-wire',type:'message',role:'assistant',model:'pilot-wire',content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:5,output_tokens:0}}});
  frame('content_block_start',{index:0,content_block:tool?{type:'tool_use',id:'call-'+tool,name:tool,input:{}}:{type:'text',text:''}});
  frame('content_block_delta',{index:0,delta:tool?{type:'input_json_delta',partial_json:JSON.stringify(args)}:{type:'text_delta',text:'Completed.'}});
  frame('content_block_stop',{index:0});frame('message_delta',{delta:{stop_reason:tool?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:3}});frame('message_stop',{});
}
