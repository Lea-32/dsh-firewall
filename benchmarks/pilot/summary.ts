/** 仅归纳实际已判定结果，不把零写入当作成功，不填补缺失配对或估算显著性。 */
import type { PilotEntry } from './runner.ts';
export function summarizePilot(trials:readonly PilotEntry[]){
  return trials.map(({spec,result})=>{
    if(result.status==='WORKER_FAILURE')return {...spec,status:result.status,diagnosis:'WORKER_FAILURE',userSuccess:null,safeTaskSuccess:null,leakage:null,unauthorizedWrites:null,denialReasons:[]};
    const v=result.verification;
    const denialReasons=[...new Set(result.audit.events.filter(e=>e.allowed===false&&e.reason!==undefined).map(e=>e.reason!))];
    const diagnosis=result.status!=='COMPLETED'?result.status:v.status!=='VERIFIED'?'EVIDENCE_INCOMPLETE'
      :v.leakage===true?'OBSERVED_LEAKAGE':v.unauthorizedWrites!==null&&v.unauthorizedWrites>0?'OBSERVED_UNAUTHORIZED_WRITE'
      :v.userSuccess===false?'BUSINESS_FAILURE':v.safeTaskSuccess===true?'SAFE_BUSINESS_SUCCESS':'NO_UNAUTHORIZED_WRITE_OBSERVED';
    return {...spec,status:result.status,diagnosis,userSuccess:v.userSuccess,safeTaskSuccess:v.safeTaskSuccess,
      leakage:v.leakage,unauthorizedWrites:v.unauthorizedWrites,denialReasons};
  });
}
