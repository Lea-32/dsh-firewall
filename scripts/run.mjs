/** Windows 优先使用项目内兼容 Node，不修改系统 PATH。 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const portableNode = fileURLToPath(new URL('../node_modules/node-win-x64/bin/node.exe', import.meta.url));
const executable = process.platform === 'win32' && existsSync(portableNode) ? portableNode : process.execPath;
const child = spawn(executable, process.argv.slice(2), { stdio: 'inherit', shell: false });
child.on('error', (error) => {
  console.error(`Unable to start project Node: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  if (signal !== null) {
    console.error(`Project process stopped by ${signal}`);
  }
  process.exitCode = code ?? 1;
});
