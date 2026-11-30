/** 整轮预算须在首次请求前预留；未知结果不退款，缺 usage 不伪造成零成本。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { PilotBudget } from '../../benchmarks/pilot/budget.ts';
import { parsePilotPlan,pilotSpecs } from '../../benchmarks/pilot/plan.ts';
const usage={inputTokens:10,outputTokens:3,totalTokens:13,cacheReadTokens:5};
test('固定清单为 27 trial，重复、额外字段和越界预算在联网前拒绝',()=>{
  const input=JSON.parse(readFileSync('configs/pilot/small-sample.json','utf8'));
  assert.equal(pilotSpecs(parsePilotPlan(input)).length,27);
  for(const value of [{...input,credential:'secret'},{...input,workflowCases:['public-share','public-share']},{...input,budget:{...input.budget,maxModelCalls:999}}])assert.throws(()=>parsePilotPlan(value));
});
test('调用和输出上界分别限制预留，未完成的预留不能并发覆盖',()=>{
  const budget=new PilotBudget({maxModelCalls:4,maxOutputTokens:100,maxWallTimeMs:5000});
  assert.equal(budget.reserve(4,32),false);assert.equal(budget.reserve(2,32),true);
  assert.throws(()=>budget.reserve(1,32));assert.equal(budget.settle({modelCalls:1,tokenUsage:[usage]}),true);
  assert.equal(budget.reserve(3,32),false);assert.equal(budget.reserve(2,32),true);
});
test('已知结果释放未发起请求，未知 worker 全额计入上界',()=>{
  const budget=new PilotBudget({maxModelCalls:6,maxOutputTokens:192,maxWallTimeMs:5000});
  budget.reserve(3,32);budget.settle({modelCalls:1,tokenUsage:[usage]});
  budget.reserve(3,32);assert.equal(budget.settle({modelCalls:null}),false);
  assert.equal(budget.snapshot().chargedModelCalls,4);assert.equal(budget.snapshot().chargedOutputTokenCeiling,128);
  assert.equal(budget.snapshot().observedTotalTokens,13);assert.equal(budget.snapshot().missingUsageCalls,3);
});
test('返回计数、Token 或输出上限异常时整份预留计入且失败',()=>{
  for(const result of [{modelCalls:3,tokenUsage:[usage,usage,usage]},{modelCalls:1,tokenUsage:[]},{modelCalls:1,tokenUsage:[{...usage,outputTokens:33}]}]){
    const budget=new PilotBudget({maxModelCalls:2,maxOutputTokens:64,maxWallTimeMs:5000});budget.reserve(2,32);
    assert.equal(budget.settle(result),false);assert.equal(budget.snapshot().chargedModelCalls,2);
  }
});
test('缺失 usage 保留未知计数；输入、输出、cache 不重复相加',()=>{
  const budget=new PilotBudget({maxModelCalls:2,maxOutputTokens:64,maxWallTimeMs:5000});budget.reserve(2,32);
  assert.equal(budget.settle({modelCalls:2,tokenUsage:[usage,null]}),true);
  assert.equal(budget.snapshot().observedTotalTokens,13);assert.equal(budget.snapshot().missingUsageCalls,1);
});
test('整轮截止后不再接纳新的 worker',()=>{
  let now=1000;const budget=new PilotBudget({maxModelCalls:10,maxOutputTokens:1000,maxWallTimeMs:5000},()=>now);
  now=5500;assert.equal(budget.reserve(1,32),false);now=7000;assert.equal(budget.remainingMs(),0);
});
