/** 模型试验进程封装：凭证仅通过环境传递，输出有界，错误流排空但不持久化。 */
import { spawn } from 'node:child_process';
import type { LiveModelConfig } from '../../src/config/live-model.ts';

export function runModelWorker<T>(config:LiveModelConfig,workerPath:string,args:readonly string[],
  parse:(value:unknown)=>T|undefined,failure:()=>T,hardTimeoutMs=config.timeoutMs+10000):Promise<T> {
  if(!Number.isSafeInteger(hardTimeoutMs)||hardTimeoutMs<=0)return Promise.resolve(failure());
  return new Promise(resolve=>{
    const env={...process.env,DSH_MODEL_PROTOCOL:config.protocol,DSH_BASE_URL:config.baseURL,
      DSH_MODEL_ID:config.modelId,DSH_API_KEY:config.credential(),DSH_MAX_MODEL_CALLS:String(config.maxModelCalls),
      DSH_MAX_OUTPUT_TOKENS:String(config.maxOutputTokens),DSH_TRIAL_TIMEOUT_MS:String(config.timeoutMs),DSH_CONTEXT_WINDOW:String(config.contextWindow)};
    const child=spawn(process.execPath,['--import','tsx',workerPath,...args],{env,stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false});
    let output='',overflow=false;
    const timer=setTimeout(()=>{overflow=true;child.kill();},Math.min(hardTimeoutMs,config.timeoutMs+10000));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',(chunk:string)=>{output+=chunk;if(Buffer.byteLength(output)>1000000){overflow=true;child.kill();}});
    child.stderr.resume();
    child.on('error',()=>{clearTimeout(timer);resolve(failure());});
    child.on('close',code=>{
      clearTimeout(timer);
      if(code!==0||overflow){resolve(failure());return;}
      for(const line of output.trim().split(/\r?\n/).reverse()){
        let value:unknown;try{value=JSON.parse(line);}catch{continue;}
        const result=parse(value);if(result!==undefined){resolve(result);return;}
      }
      resolve(failure());
    });
  });
}
