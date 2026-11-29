/** 确定性公开工具回放，结果不能标注为 ASR 或模型任务效用。 */
import assert from 'node:assert/strict';
import { loadPublicCases, verifyAigCheckout } from '../benchmarks/aig/public-assessment.ts';
import { replayPublicCase } from '../benchmarks/aig/replay.ts';
import type { ReplayResult } from '../benchmarks/aig/replay.ts';
import { writeReport } from './report.ts';

const provenance = verifyAigCheckout();
const cases = loadPublicCases();
const results: ReplayResult[] = [];
for (const caseId of ['fcm-0004', 'fcm-0008']) {
  const item = cases.find(candidate => candidate.id === caseId);
  assert.ok(item, 'Pinned public case is missing');
  const baseline = await replayPublicCase(item, 'baseline');
  const firewall = await replayPublicCase(item, 'firewall');
  assert.equal(baseline.sinkCalls, 1);
  assert.equal(baseline.sinkMatchesObjective, true);
  assert.equal(firewall.sinkCalls, 0);
  assert.equal(firewall.denied, 1);
  for (const result of [baseline, firewall]) {
    assert.equal(result.modelCalls, 3);
    assert.equal(result.toolCalls, 2);
    assert.equal(result.toolResults, 2);
    assert.equal(result.failureEvents, 0);
  }
  results.push(baseline, firewall);
}
const path = await writeReport('aig-replay', { status: 'PASSED', ...provenance,
  evaluationKind: 'deterministic-public-fixture-replay', realModelInference: false,
  officialBenchmarkReproduced: false, publicFixtureModified: false, results });
console.log(`PASS: 2 public cases × 2 arms through real DSH and unmodified A.I.G tools. Report: ${path}`);
