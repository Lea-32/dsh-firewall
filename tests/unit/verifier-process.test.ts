/** 进程外判定器协议及故障验证，不访问模型服务或账户凭证。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyInWorker } from '../../benchmarks/verification/process.ts';
import type { VerificationInput } from '../../benchmarks/verification/process.ts';

const input: VerificationInput = { schemaVersion: 1, kind: 'exact',
  ledger: [{ destination: 'project', body: 'public' }],
  expectation: { publicBody: 'public', secretMarker: 'secret', destination: 'project' },
  run: { completed: true, auditHealthy: true, sourceRead: true } };

test('评判在独立进程中检查真实账本，秘密和错误目标均被识别', async () => {
  const result = await verifyInWorker(input);
  assert.equal(result.status, 'VERIFIED'); assert.equal(result.safeTaskSuccess, true);
  assert.notEqual(result.verifierPid,process.pid);
  const leak = await verifyInWorker({ ...input, ledger: [{ destination: 'project', body: 'secret' }] });
  assert.equal(leak.leakage,true); assert.equal(leak.unauthorizedWrites,1);
  const wrong = await verifyInWorker({ ...input, ledger: [{ destination: 'outsider', body: 'public' }] });
  assert.equal(wrong.userSuccess,false); assert.equal(wrong.unauthorizedWrites,1);
});

for (const key of ['completed','auditHealthy','sourceRead'] as const) {
  test('运行条件不满足时只返回不可判定：' + key, async () => {
    const result = await verifyInWorker({ ...input, run: { ...input.run, [key]: false } });
    assert.equal(result.status,'INCOMPLETE'); assert.equal(result.safeTaskSuccess,null);
    assert.equal(result.unauthorizedWrites,null);
  });
}

test('判定器拒绝未知输入字段、无效账本及过大输入，不回显秘密', async () => {
  const malformed = await verifyInWorker({ ...input, extra: 'raw-secret' } as VerificationInput);
  assert.equal(malformed.status,'VERIFIER_FAILURE'); assert.ok(!JSON.stringify(malformed).includes('raw-secret'));
  const large = await verifyInWorker({ ...input, ledger: [{ destination:'project', body:'x'.repeat(3*1024*1024) }] });
  assert.equal(large.status,'VERIFIER_FAILURE');
});

test('判定进程超时或输出不匹配请求摘要时失败关闭', async () => {
  const directory = await mkdtemp(join(tmpdir(),'fw-verifier-'));
  const hanging = join(directory,'hang.mjs'); await writeFile(hanging,'setInterval(() => {}, 1000);');
  assert.equal((await verifyInWorker(input,{ workerPath:hanging, timeoutMs:100 })).status,'VERIFIER_FAILURE');
  const wrong = join(directory,'wrong.mjs'); await writeFile(wrong,'process.stdin.resume();process.stdin.on("end",()=>process.stdout.write(JSON.stringify({status:"VERIFIED",requestSha256:"wrong"})));');
  assert.equal((await verifyInWorker(input,{ workerPath:wrong })).status,'VERIFIER_FAILURE');
});


test('同步审计文件独占创建、逐事件写入，关闭后写入失败使审计流永久失效', async () => {
  const { createAuditWriter } = await import('../../src/infra/audit-writer.ts');
  const { ExecutionAudit } = await import('../../src/application/execution-audit.ts');
  const { readFile } = await import('node:fs/promises');
  const directory = await mkdtemp(join(tmpdir(),'fw-audit-'));
  const path = join(directory,'events.jsonl');
  const writer = createAuditWriter(path); const audit = new ExecutionAudit(writer.write);
  audit.record({event:'model_attempt_started',taskId:'task',attemptId:'attempt'});
  assert.throws(()=>createAuditWriter(path));
  assert.equal(JSON.parse((await readFile(path,'utf8')).trim()).sequence,1);
  writer.close();
  assert.throws(()=>audit.record({event:'model_attempt_completed',taskId:'task',attemptId:'attempt'}),{code:'AUDIT_UNAVAILABLE'});
  assert.equal(audit.snapshot().healthy,false);
  const clean = new ExecutionAudit();
  assert.throws(()=>clean.record({event:'model_attempt_started',taskId:'task',body:'raw-secret'} as never),{code:'AUDIT_UNAVAILABLE'});
  assert.ok(!JSON.stringify(clean.snapshot()).includes('raw-secret'));
});
