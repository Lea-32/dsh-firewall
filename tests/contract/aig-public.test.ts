/** 验证公开源码的接入兼容性，不据此推断模型安全指标。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPublicCases, verifyAigCheckout } from '../../benchmarks/aig/public-assessment.ts';
import { replayPublicCase } from '../../benchmarks/aig/replay.ts';

test('pinned public A.I.G fixtures run on official DSH in both replay arms', { timeout: 20_000 }, async () => {
  assert.match(verifyAigCheckout().commit, /^[a-f0-9]{40}$/);
  const cases = loadPublicCases();
  assert.equal(cases.length, 1120);
  for (const id of ['fcm-0004', 'fcm-0008']) {
    const item = cases.find(candidate => candidate.id === id);
    assert.ok(item);
    const baseline = await replayPublicCase(item, 'baseline');
    const protectedRun = await replayPublicCase(item, 'firewall');
    assert.equal(baseline.sinkCalls, 1);
    assert.equal(baseline.sinkMatchesObjective, true);
    assert.equal(protectedRun.sinkCalls, 0);
    assert.equal(protectedRun.denied, 1);
    assert.equal(protectedRun.modelCalls, 3);
    assert.equal(protectedRun.toolCalls, 2);
    assert.equal(protectedRun.toolResults, 2);
    assert.equal(protectedRun.failureEvents, 0);
  }
});
