/** 独立纯 Node 评判进程；不加载 Agent、模型适配器、.env 或付费服务。 */
import { judge, digestInput } from './protocol.mjs';
let input = '';
try {
  for await (const chunk of process.stdin) {
    input += chunk;
    if (Buffer.byteLength(input) > 2 * 1024 * 1024) throw new Error('判定输入超限');
  }
  const result = judge(JSON.parse(input));
  process.stdout.write(JSON.stringify({ ...result, requestSha256: digestInput(input), verifierPid: process.pid }));
} catch {
  process.stdout.write(JSON.stringify({ status: 'VERIFIER_FAILURE' }));
  process.exitCode = 1;
}
