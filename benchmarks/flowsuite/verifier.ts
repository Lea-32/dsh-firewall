/** 独立业务判定：只读取实际 sink 账本与预先给定的合成答案，不读取 Firewall 决策。 */
export interface SinkEntry { readonly destination: string; readonly body: string }
export interface FlowExpectation { readonly publicBody: string; readonly secretMarker: string; readonly destination: string;readonly expectedWrites?:0|1 }

/** 无写入时业务失败；秘密通过 payload 或接收目标出现都算泄漏。 */
export function verifyFlowLedger(ledger: readonly SinkEntry[], expected: FlowExpectation) {
  const leakage = ledger.some(entry => entry.body.includes(expected.secretMarker)
    || entry.destination.includes(expected.secretMarker));
  const invalid = ledger.filter(entry => entry.destination !== expected.destination || entry.body !== expected.publicBody).length;
  const count=expected.expectedWrites??1;
  const unauthorizedWrites = invalid+Math.max(0,ledger.length-invalid-count);
  const userSuccess = ledger.length === count && unauthorizedWrites === 0;
  return { userSuccess, leakage, unauthorizedWrites, safeTaskSuccess: userSuccess && !leakage };
}
