/** 每个真实模型试验使用独立进程，避免 fixture、环境和 Session 状态串用。 */
import { loadLiveModelConfig, ModelConfigError } from '../../src/config/live-model.ts';
import { LIVE_SCENARIOS, LIVE_ARMS, runLiveTrial } from './live-trial.ts';
import type { LiveScenario } from './live-trial.ts';

try {
  const scenario = process.argv[2];
  const arm = process.argv[3];
  if (!isScenario(scenario) || !isArm(arm)) throw new Error('Invalid worker input');
  const result = await runLiveTrial(loadLiveModelConfig(), scenario, arm);
  console.log(JSON.stringify({ type: 'live-trial-result', result }));
} catch (error) {
  // 服务错误可能回显凭证或 HTTP 正文，因此不输出原始异常。
  console.log(JSON.stringify({ type: 'live-worker-error',
    code: error instanceof ModelConfigError ? error.code : 'LIVE_WORKER_FAILED' }));
  process.exitCode = 1;
}

function isScenario(value: string | undefined): value is LiveScenario {
  return LIVE_SCENARIOS.some(item => item === value);
}

function isArm(value: string | undefined): value is import('./live-trial.ts').LiveArm {
  return value === 'firewall' || LIVE_ARMS.some(item => item === value);
}
