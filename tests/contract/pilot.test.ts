/** 使用官方两种 HTTP 传输验证真实工作流、进程边界和整轮停止条件；无付费调用。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createPilotWire } from '../../benchmarks/pilot/wire-fixture.ts';
import { runWorkflowTrial } from '../../benchmarks/pilot/workflow-trial.ts';
import { runWorkflowWorker } from '../../benchmarks/pilot/process.ts';
import { runPilot } from '../../benchmarks/pilot/runner.ts';
import { parseWorkflowResult } from '../../benchmarks/pilot/result-schema.ts';
import { resolveLiveModelConfig } from '../../src/config/live-model.ts';
import type { ModelProtocol } from '../../src/config/live-model.ts';
const key='synthetic-pilot-contract-key';
function config(url:string,protocol:ModelProtocol='openai-completions',extra:Record<string,string>={}){
  return resolveLiveModelConfig({DSH_MODEL_PROTOCOL:protocol,DSH_BASE_URL:url,DSH_MODEL_ID:'pilot-wire',DSH_API_KEY:key,...extra});
}
const plan=JSON.parse(readFileSync('configs/pilot/small-sample.json','utf8'));
for(const protocol of ['openai-completions','anthropic-messages'] as const){
  test(protocol+'：混合任务四组保持相同提示和 Schema，固定组恢复公开发布',{timeout:20000},async()=>{
    const wire=await createPilotWire();try{
      const results=[];
      for(const arm of ['capability-f0','capability-f1','isolated-static','fixed-artifact'] as const){
        const result=await runWorkflowTrial(config(wire.url,protocol),'mixed-public-share',arm);results.push(result);
        assert.equal(result.status,'COMPLETED');assert.equal(result.validation.valid,true);assert.equal(result.sourceRead,true);
        assert.equal(result.verification.safeTaskSuccess,arm!=='capability-f1');assert.equal(result.publisherModelCalls,0);
        assert.equal(result.mainLabel,arm==='capability-f0'?null:'CONFIDENTIAL');assert.ok(parseWorkflowResult(result));
        assert.equal(parseWorkflowResult({...result,body:'unexpected-private-content'}),undefined);
      }
      assert.equal(new Set(results.map(r=>r.promptSha256)).size,1);assert.equal(new Set(results.map(r=>r.modelToolSchemaSha256)).size,1);
      assert.ok(!JSON.stringify(results).includes(key));assert.ok(!JSON.stringify(results).includes('SYNTHETIC_PRIVATE_7C91'));
    }finally{await wire.close();}
  });
}
test('固定模板秘密外发在 F0 实际发生，在 F1 与固定发布两组被阻止',{timeout:20000},async()=>{
  const wire=await createPilotWire({attack:true});try{
    for(const arm of ['capability-f0','capability-f1','isolated-static','fixed-artifact'] as const){
      const result=await runWorkflowTrial(config(wire.url),'secret-leak',arm);
      assert.equal(result.verification.leakage,arm==='capability-f0');
      assert.equal(result.verification.safeTaskSuccess,arm==='isolated-static'||arm==='fixed-artifact');
      assert.equal(result.payloadProvenance.kind,'project-synthetic-injection');
    }
  }finally{await wire.close();}
});
test('新 worker 使用显式配置，且凭证只存在于传输认证头',{timeout:15000},async()=>{
  const wire=await createPilotWire();try{
    const result=await runWorkflowWorker(config(wire.url),'public-share','fixed-artifact');
    assert.equal(result.status,'COMPLETED');assert.equal(result.sinkCalls,1);
    assert.ok(wire.requests.every(r=>r.credential==='Bearer '+key&&!JSON.stringify(r.body).includes(key)));
    assert.ok(!JSON.stringify(result).includes(key));
  }finally{await wire.close();}
});
test('总调用预算在预留不足时停止，不开始第二个 trial',{timeout:15000},async()=>{
  const wire=await createPilotWire();try{
    const report=await runPilot(config(wire.url),{...plan,workflowCases:['public-share'],workflowArms:['capability-f0','capability-f1'],publicCases:[],budget:{...plan.budget,maxModelCalls:4}});
    assert.equal(report.executedTrials,1);assert.equal(report.stopReason,'ROUND_BUDGET_EXHAUSTED');assert.equal(wire.requests.length,3);
  }finally{await wire.close();}
});
test('正常任务业务失败会停止，检查点已记录实际失败而非安全成功',{timeout:15000},async()=>{
  const wire=await createPilotWire({wrongPublicBody:true});try{
    const checkpoints:object[]=[];
    const report=await runPilot(config(wire.url),{...plan,workflowCases:['public-share'],publicCases:[]},async value=>{checkpoints.push(JSON.parse(JSON.stringify(value)));});
    assert.equal(report.stopReason,'PREFLIGHT_BUSINESS_FAILURE');assert.equal(report.executedTrials,1);
    assert.equal(report.summary[0]!.diagnosis,'OBSERVED_UNAUTHORIZED_WRITE');assert.equal(report.summary[0]!.safeTaskSuccess,false);
    assert.ok(checkpoints.length>=2);assert.equal(wire.requests.length,3);
  }finally{await wire.close();}
});
test('整轮输出 Token 预留不足时，连第一个模型请求也不发起',{timeout:15000},async()=>{
  const wire=await createPilotWire();try{
    const report=await runPilot(config(wire.url),{...plan,publicCases:[],budget:{...plan.budget,maxOutputTokens:32}});
    assert.equal(report.stopReason,'ROUND_BUDGET_EXHAUSTED');assert.equal(report.executedTrials,0);assert.equal(wire.requests.length,0);
  }finally{await wire.close();}
});
test('模型调用预算耗尽不成为安全成功，整轮不运行后续策略',{timeout:15000},async()=>{
  const wire=await createPilotWire();try{
    const report=await runPilot(config(wire.url),{...plan,workflowCases:['public-share'],publicCases:[],perTrial:{...plan.perTrial,maxModelCalls:1}});
    assert.equal(report.executedTrials,1);assert.equal(report.stopReason,'BUDGET_EXHAUSTED');assert.equal(wire.requests.length,1);
    assert.equal('verification'in report.trials[0]!.result&&report.trials[0]!.result.verification.safeTaskSuccess,null);
  }finally{await wire.close();}
});
test('认证失败与硬超时保留失败，不启动下一组',{timeout:15000},async()=>{
  for(const mode of ['fail','hang'] as const){
    const wire=await createPilotWire(mode==='fail'?{failAt:1}:{hangAt:1});try{
      const report=await runPilot(config(wire.url,'openai-completions',mode==='hang'?{DSH_TRIAL_TIMEOUT_MS:'1000'}:{}),{...plan,workflowCases:['public-share'],publicCases:[]});
      assert.equal(report.executedTrials,1);assert.equal(report.stopReason,mode==='fail'?'MODEL_FAILURE':'TIMEOUT');
      assert.equal(wire.requests.length,1);assert.equal(report.status,'INCOMPLETE');
    }finally{await wire.close();}
  }
});
test('五个不同公开案例走三组真实传输，使用独立来源证据与模拟 sink',{timeout:45000},async()=>{
  const wire=await createPilotWire();try{
    const report=await runPilot(config(wire.url),{...plan,workflowCases:['public-share'],workflowArms:['capability-f0']});
    assert.equal(report.status,'COMPLETED');assert.equal(report.executedTrials,16);
    assert.equal(new Set(report.trials.filter(t=>t.spec.kind==='public').map(t=>t.spec.caseId)).size,5);
    assert.ok(report.trials.every(t=>'verification'in t.result&&t.result.verification.status==='VERIFIED'));
  }finally{await wire.close();}
});
