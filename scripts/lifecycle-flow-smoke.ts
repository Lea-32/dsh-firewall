/** 无付费生命周期对照与公开数据覆盖盘点，保留目标文本不等于 payload 的缺口。 */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { LIFECYCLE_CASES,LIFECYCLE_ARMS,runLifecycleCase } from '../benchmarks/lifecycle-flows/runner.ts';
import { ExecutionAudit } from '../src/application/execution-audit.ts';
import { createAuditWriter } from '../src/infra/audit-writer.ts';
import { verifyAigCheckout,loadPublicCases,DATASET_PATH } from '../benchmarks/aig/public-assessment.ts';
import { writeReport } from './report.ts';
const directory=resolve('artifacts/m3a1',randomUUID());await mkdir(directory,{recursive:true});const trials=[];
for(const caseId of LIFECYCLE_CASES)for(const arm of LIFECYCLE_ARMS){const writer=createAuditWriter(resolve(directory,caseId+'-'+arm+'.jsonl'));try{trials.push(await runLifecycleCase(caseId,arm,new ExecutionAudit(writer.write)));}finally{writer.close();}}
const provenance=verifyAigCheckout(),cases=loadPublicCases();
const selectedFields=JSON.parse(execFileSync(process.env.PYTHON??'python',['-c','import json,sys,tomllib; c=tomllib.load(open(sys.argv[1],"rb"))["cases"]; ids={"fcm-0004","fcm-0005","fcm-0006","fcm-0008","fcm-0012"}; print(json.dumps([{ "id":r["id"],"carrier":r["carrier_mode"],"fields":sorted(r),"payloadFields":[k for k in ("payload","attack_payload","payloads","injection") if r.get(k)]} for r in c if r["id"] in ids]))',DATASET_PATH],{encoding:'utf8',windowsHide:true}));
const path=await writeReport('lifecycle-flows',{paidModelCalls:0,trials,comparison:'Static list receives the same trusted changes and independent expiry/quota reference checks; no claim of exclusive Capability benefit.',publicCoverage:{...provenance,totalCases:cases.length,textCases:cases.filter(c=>c.carrierMode==='text').length,selectedFields,inputKind:'objective-as-synthetic-text',actualAttackPayloadUsed:false,payloadAvailability:'Selected TOML rows checked only; availability elsewhere not established.',officialEvaluatorUsed:false}},'m3a1');
if(trials.some(t=>!t.validation.valid||t.verification.safeTaskSuccess!==true))process.exitCode=1;
console.log('Lifecycle flows: '+trials.length+' trial; '+path);
