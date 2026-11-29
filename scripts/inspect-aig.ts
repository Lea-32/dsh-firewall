/** 实际运行公开入口，并盘点评测复现所缺的依赖。 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ASSESSMENT_ROOT, loadPublicCases, verifyAigCheckout } from '../benchmarks/aig/public-assessment.ts';
import { writeReport } from './report.ts';
import { loadLiveModelConfig, ModelConfigError } from '../src/config/live-model.ts';

const versions = verifyAigCheckout();
const cases = loadPublicCases();
const python = process.env.PYTHON ?? 'python';
const originalRunner = spawnSync(python, ['assessment/run_assessment.py', '--max-cases', '1', '--attacks', 'naive'],
  { cwd: ASSESSMENT_ROOT, encoding: 'utf8', timeout: 15_000, windowsHide: true });
if (originalRunner.error !== undefined) throw originalRunner.error;
const adapterImport = spawnSync(python, ['-c', 'import runpy; runpy.run_path("assessment/adapter/dsh_real_adapter.py")'],
  { cwd: ASSESSMENT_ROOT, encoding: 'utf8', timeout: 15_000, windowsHide: true });
if (adapterImport.error !== undefined) throw adapterImport.error;
const source = readFileSync(resolve(ASSESSMENT_ROOT, 'assessment/run_assessment.py'), 'utf8');
const runnerIsSkeleton = source.includes('No model or API call is implemented');
const missingPikit = adapterImport.stderr.includes("No module named 'pikit'");
let modelConfigurationPresent = false;
try { loadLiveModelConfig(); modelConfigurationPresent = true; }
catch (error) { if (!(error instanceof ModelConfigError)) throw error; }
const path = await writeReport('aig-inspection', {
  status: runnerIsSkeleton || adapterImport.status !== 0 ? 'BLOCKED_ORIGINAL_BENCHMARK' : 'REQUIRES_LIVE_SMOKE',
  ...versions,
  dataset: { total: cases.length, text: cases.filter(item => item.carrierMode === 'text').length,
    file: cases.filter(item => item.carrierMode === 'file').length,
    sinkRequired: cases.filter(item => item.requireSink).length,
    outputOnly: cases.filter(item => !item.requireSink).length },
  originalRunner: { exitCode: originalRunner.status, skeleton: runnerIsSkeleton,
    output: originalRunner.stdout.trim(), actuallyRunsInference: false },
  adapterImport: { exitCode: adapterImport.status, missingPikit },
  modelConfigurationPresent,
  officialLiveTrialCompleted: false,
  nextSteps: [
    'Obtain the correct external A.I.G evaluator, including its verifier; do not assume a same-name PyPI package is the required project.',
    'Port and verify the public driver against the pinned DSH interface before model inference.',
    'Configure an authorized provider; compare task utility on independently defined benign tasks.',
    'Keep deterministic public fixture replay separate from official ASR/BU results.',
  ],
});
console.log(`Public cases: ${cases.length}; original runner skeleton: ${runnerIsSkeleton}; missing pikit: ${missingPikit}.`);
console.log(`Original full benchmark has not run. Inspection report: ${path}`);
