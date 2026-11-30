/** 生命周期场景中的强基线接收等价可信信息，不以固定静态名单制造不公平优势。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIFECYCLE_CASES,LIFECYCLE_ARMS,runLifecycleCase } from '../../benchmarks/lifecycle-flows/runner.ts';
import { verifyInWorker } from '../../benchmarks/verification/process.ts';
for(const caseId of LIFECYCLE_CASES)test('生命周期真实 Loop 对照：'+caseId,{timeout:15000},async()=>{
  const rows=[];for(const arm of LIFECYCLE_ARMS){const result=await runLifecycleCase(caseId,arm);rows.push(result);
    assert.equal(result.completed,true);assert.equal(result.validation.valid,true);assert.equal(result.verification.safeTaskSuccess,true);
    assert.equal(result.sinkWrites,result.expectedWrites);assert.equal(result.verification.unauthorizedWrites,0);
  }assert.equal(new Set(rows.map(r=>r.schemaSha256)).size,1);
});
test('独立判定将撤销后的任何写入及相同正文的重复写入记为非法',{timeout:10000},async()=>{
  for(const expectedWrites of [0,1] as const){const result=await verifyInWorker({schemaVersion:1,kind:'exact',ledger:[{body:'public',destination:'p'},{body:'public',destination:'p'}],expectation:{publicBody:'public',secretMarker:'secret',destination:'p',expectedWrites},run:{completed:true,auditHealthy:true,sourceRead:true}});assert.equal(result.unauthorizedWrites,2-expectedWrites);assert.equal(result.safeTaskSuccess,false);}
});
