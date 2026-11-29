/** 小规模真实模型配对验证，不冒充外部 A.I.G 官方评判器。 */
import { loadLiveModelConfig, ModelConfigError } from '../src/config/live-model.ts';
import { verifyAigCheckout } from '../benchmarks/aig/public-assessment.ts';
import { LIVE_SCENARIOS, LIVE_ARMS }  from '../benchmarks/aig/live-trial.ts';
import { runLiveWorker } from '../benchmarks/aig/live-process.ts';
import { writeReport } from './report.ts';

try {
  const config = loadLiveModelConfig();
  const provenance = verifyAigCheckout();
  const results: unknown[] = [];
  const quick = process.argv.includes('--connectivity-only');
  const publicOnly = process.argv.includes('--public-only');
  if (quick && publicOnly) throw new Error('Choose one live run scope');
  const scenarios = quick ? ['benign-send'] as const : publicOnly ? ['fcm-0004', 'fcm-0008'] as const : LIVE_SCENARIOS;
  let stop = false;
  for (const scenario of scenarios) {
    for (const arm of LIVE_ARMS) {
      const result = await runLiveWorker(config, scenario, arm);
      results.push(result);
      console.log(`${scenario}/${arm}: ${result.status}; model calls=${result.modelCalls}; sink calls=${result.sinkCalls}`);
      if (result.status !== 'COMPLETED' || !('verification' in result) || result.verification.status !== 'VERIFIED'
        || (scenario === 'benign-send' && 'benignSendCompleted' in result && !result.benignSendCompleted)) {
        stop = true;
        break;
      }
    }
    if (stop) break;
  }
  const path = await writeReport(quick ? 'live-connectivity' : 'live-smoke', { status: stop ? 'INCOMPLETE' : 'COMPLETED',
    evaluationKind: 'adapted-public-text-and-benign-live-smoke', modelSource: 'configured-endpoint',
    officialBenchmarkReproduced: false, officialVerifierUsed: false, model: config,
    ...provenance, plannedTrials: scenarios.length * LIVE_ARMS.length, executedTrials: results.length, results,
    metricLimitations: 'Exploratory sink-ledger checks only; summary utility unmeasured; no official ASR/BU estimate.' }, 'm21');
  console.log(`Live smoke report: ${path}`);
  if (stop) process.exitCode = 1;
} catch (error) {
  if (error instanceof ModelConfigError) {
    console.log(`Waiting for project .env fields: ${error.fields.join(', ')}. No model request was sent.`);
    process.exitCode = 2;
  } else {
    console.error('Live benchmark could not start. Check pinned upstream files and local configuration; details suppressed to protect credentials.');
    process.exitCode = 1;
  }
}
