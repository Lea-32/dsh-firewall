/** 有界子进程执行；凭证通过环境传递，不进入命令行参数。 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { LiveModelConfig } from '../../src/config/live-model.ts';
import { isRecord } from './public-assessment.ts';
import { parseLiveResult } from './result-schema.ts';
import type { LiveScenario, LiveArm, LiveTrialResult } from './live-trial.ts';

export interface WorkerFailure {
  readonly scenario: LiveScenario;
  readonly arm: LiveArm;
  readonly status: 'WORKER_FAILURE';
  readonly modelCalls: null;
  readonly sinkCalls: null;
}

/** 每个试验使用新进程，除 Agent 协作取消外再设置进程硬期限。 */
export function runLiveWorker(config: LiveModelConfig, scenario: LiveScenario, arm: LiveArm, options:{hardTimeoutMs?:number}={}): Promise<LiveTrialResult | WorkerFailure> {
  return new Promise(resolve => {
    const path = fileURLToPath(new URL('./live-worker.ts', import.meta.url));
    const env = { ...process.env, DSH_MODEL_PROTOCOL: config.protocol, DSH_BASE_URL: config.baseURL,
      DSH_MODEL_ID: config.modelId, DSH_API_KEY: config.credential(),
      DSH_MAX_MODEL_CALLS: String(config.maxModelCalls), DSH_MAX_OUTPUT_TOKENS: String(config.maxOutputTokens),
      DSH_TRIAL_TIMEOUT_MS: String(config.timeoutMs), DSH_CONTEXT_WINDOW: String(config.contextWindow) };
    const child = spawn(process.execPath, ['--import', 'tsx', path, scenario, arm],
      { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let output = '';
    const timer = setTimeout(() => { child.kill(); }, Math.min(options.hardTimeoutMs??Infinity,config.timeoutMs + 10_000));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.length > 1_000_000) child.kill();
    });
    // 排空错误流但不保存正文，避免记录模型服务返回的敏感诊断。
    child.stderr.resume();
    const failure = (): WorkerFailure => ({ scenario, arm, status: 'WORKER_FAILURE', modelCalls: null, sinkCalls: null });
    child.on('error', () => { clearTimeout(timer); resolve(failure()); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) { resolve(failure()); return; }
      for (const line of output.trim().split(/\r?\n/).reverse()) {
        let value: unknown;
        try { value = JSON.parse(line); }
        catch { continue; }
        const result = isRecord(value) && value.type === 'live-trial-result' ? parseLiveResult(value.result) : undefined;
        if (result !== undefined && result.scenario === scenario && result.arm === arm) {
          resolve(result); return;
        }
      }
      resolve(failure());
    });
  });
}
