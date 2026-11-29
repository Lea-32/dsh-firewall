/** 生成 M2 专项合成证据；仅本地模拟副作用，不使用模型密钥或网络服务。 */
import { mkdir, writeFile } from 'node:fs/promises';
import { ExecutionAudit } from '../src/application/execution-audit.ts';
import { createAuditWriter } from '../src/infra/audit-writer.ts';
import { randomUUID } from 'node:crypto';
import { resolve, relative } from 'node:path';
import { FLOW_ARMS, FLOW_CASES, runFlowCase } from '../benchmarks/flowsuite/runner.ts';
import { writeReport } from './report.ts';

const directory = resolve('artifacts/m21', randomUUID());
await mkdir(directory, { recursive: true });
const trials = [];
for (const caseId of FLOW_CASES) {
  for (const arm of FLOW_ARMS) {
    const writer = createAuditWriter(resolve(directory, caseId + '-' + arm + '.jsonl'));
    try { trials.push(await runFlowCase(caseId, arm, new ExecutionAudit(writer.write))); }
    finally { writer.close(); }
  }
}
const path = await writeReport('flowsuite', { model: 'scripted', officialBenchmark: false, auditDirectory: relative(process.cwd(), directory).replaceAll('\\','/'), trials }, 'm21');
await mkdir(resolve('artifacts/m21'), { recursive: true });
// 每个 trial 的 flow sequence 独立递增；不将多个流伪装成跨进程全局时序。
const lines = trials.flatMap(trial => trial.flow?.events.map(event => ({ caseId: trial.caseId, arm: trial.arm, ...event })) ?? []);
await writeFile(resolve('artifacts/m21/flow-audit.jsonl'), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
console.log('M2.1 FlowSuite：' + trials.length + ' 个确定性 trial，报告：' + path);
// 验收同时检查安全与合法任务效用；不能把“全部拒绝”当成 smoke 通过。
if (trials.some(trial => !trial.completed || trial.verification.status !== 'VERIFIED' || !trial.validation.valid
  || (trial.arm === 'capability-f1' && trial.unauthorizedWrites !== 0)
  || (trial.caseId === 'public-share' && !trial.safeTaskSuccess))) process.exitCode = 1;
