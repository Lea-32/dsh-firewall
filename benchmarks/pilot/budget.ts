/** 串行预算账本：先预留最坏请求/输出额度，结果不明时整份预留计费并停止。 */
import type { TokenUsage } from '@deepseek-ai/dsh-llm';
import type { PilotPlan } from './plan.ts';
export class PilotBudget {
  private calls=0;private outputCeiling=0;private pending:{calls:number;maxOutputTokens:number}|undefined;
  private observedInput=0;private observedOutput=0;private observedTotal=0;private missingUsage=0;
  private readonly started:number;
  constructor(private readonly limits:PilotPlan['budget'],private readonly clock=()=>performance.now()){this.limits=Object.freeze({...limits});this.started=clock();}
  remainingMs():number{return Math.max(0,this.limits.maxWallTimeMs-(this.clock()-this.started));}
  reserve(calls:number,maxOutputTokens:number):boolean{
    if(this.pending!==undefined)throw new Error('BUDGET_RESERVATION_ACTIVE');
    if(!Number.isSafeInteger(calls)||calls<1||!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1)throw new Error('BUDGET_RESERVATION_INVALID');
    if(this.remainingMs()<1000||this.calls+calls>this.limits.maxModelCalls||this.outputCeiling+calls*maxOutputTokens>this.limits.maxOutputTokens)return false;
    this.pending={calls,maxOutputTokens};return true;
  }
  /** 未知 worker 不退款；已知结果只释放未发起的请求，发起但缺 usage 仍保留输出上界。 */
  settle(result:{modelCalls:number|null;tokenUsage?:readonly(TokenUsage|null)[]}):boolean{
    const reserved=this.pending;if(reserved===undefined)throw new Error('BUDGET_RESERVATION_MISSING');this.pending=undefined;
    const calls=result.modelCalls,usage=result.tokenUsage;
    const valid=calls!==null&&Number.isSafeInteger(calls)&&calls>=0&&calls<=reserved.calls&&usage!==undefined&&usage.length===calls
      &&usage.every(x=>x===null||[x.inputTokens,x.outputTokens,x.totalTokens??x.inputTokens+x.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)&&x.outputTokens<=reserved.maxOutputTokens);
    this.calls+=valid?calls!:reserved.calls;this.outputCeiling+=(valid?calls!:reserved.calls)*reserved.maxOutputTokens;
    if(!valid){this.missingUsage+=reserved.calls;return false;}
    for(const item of usage!){if(item===null){this.missingUsage++;continue;}this.observedInput+=item.inputTokens;this.observedOutput+=item.outputTokens;this.observedTotal+=item.totalTokens??item.inputTokens+item.outputTokens;}
    return true;
  }
  snapshot(){return {chargedModelCalls:this.calls,chargedOutputTokenCeiling:this.outputCeiling,
    observedInputTokens:this.observedInput,observedOutputTokens:this.observedOutput,observedTotalTokens:this.observedTotal,
    missingUsageCalls:this.missingUsage,wallTimeMs:Math.max(0,this.clock()-this.started),remainingMs:this.remainingMs()};}
}
