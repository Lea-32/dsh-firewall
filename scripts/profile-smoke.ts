/** 使用固定官方 CLI 和独立 DSH_HOME 实际安装、启动、卸载 tarball；保留证据。 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, delimiter } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { writeReport } from './report.ts';

const root = process.cwd();
const directory = resolve('artifacts/m3a1/profile-' + randomUUID()); mkdirSync(directory,{recursive:true});
const cli = resolve('.tools/dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js');
const npmCli = process.env.npm_execpath;
assert.ok(npmCli, '请通过 npm run profile:smoke 启动验证');
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DSH_')));
const env = { ...inherited, PATH: dirname(process.execPath) + delimiter + process.env.PATH, DSH_HOME: resolve(directory,'home'), npm_config_ignore_scripts:'true',
  npm_config_cache:resolve('.tools/npm-cache'), npm_config_registry:'https://registry.npmjs.org' };
function run(command:string,args:string[], timeout=180000) {
  const result=spawnSync(command,args,{cwd:args[0] === cli ? directory : root,env,encoding:'utf8',timeout,windowsHide:true,shell:false});
  // 只执行受控命令和生成路径；不给 shell 拼入模型参数或外部凭证。
  if(result.status!==0) throw new Error('安装验证命令失败：'+command+' '+args[0]+' '+String(result.stderr).slice(-1800));
  return result.stdout;
}
const packed=JSON.parse(run(process.execPath,[npmCli,'pack','--ignore-scripts','--json','--pack-destination',directory]));
const tarball=resolve(directory,packed[0].filename);
const files=packed[0].files.map((entry:{path:string})=>entry.path);
assert.ok(files.includes('cordis.patch.yml')); assert.ok(files.includes('dist/adapters/dsh/plugin.js'));
assert.ok(!files.some((file:string)=>file.startsWith('.env')||file.startsWith('artifacts/')||file.startsWith('.upstream/')));
run(process.execPath,[cli,'plugin','--profile','firewall-probe','add',tarball,'--ignore-scripts','--registry','https://registry.npmjs.org']);
const manifestPath=resolve(env.DSH_HOME,'profiles/firewall-probe/package.json');
assert.ok(JSON.parse(readFileSync(manifestPath,'utf8')).dsh.profile.bundles.includes('dsh-firewall'));
const dump=run(process.execPath,[cli,'--profile','firewall-probe','--dump-config']);
assert.ok(dump.includes('dsh-firewall/plugin'));
// 停用 base 中所有非内核插件，不启动 Shell、provider、持久化或网络服务。
const base=readFileSync(resolve('.tools/dsh-cli/node_modules/@deepseek-ai/dsh-base/cordis.patch.yml'),'utf8');
const ids=[...base.matchAll(/^    - id: (.+)$/gm)].map(match=>match[1]!.trim());
const kernel=new Set(['llm','session','session-projection','system-prompt','tools','tool-executor-native','agent','agent-loop']);
const overlay: ({id:string;disabled:boolean}|{insert:{id:string;name:string}[]})[]=ids.map(id=>({id,disabled:!kernel.has(id)}));
overlay.push({insert:[{id:'firewall-probe',name:resolve('scripts/profile-probe.mjs')}] });
const patch=resolve(directory,'isolation.patch.json');writeFileSync(patch,JSON.stringify(overlay));
const output=run(process.execPath,[cli,'--profile','firewall-probe','--patch',patch],30000);
const line=output.split(/\r?\n/).find(value=>value.startsWith('FIREWALL_PROFILE_RESULT '));assert.ok(line,output.slice(-5000));
const probe=JSON.parse(line.slice('FIREWALL_PROFILE_RESULT '.length));
assert.equal(probe.mixedPublicDenied,true);assert.equal(probe.cancelledTaskDenied,true);assert.equal(probe.settledCleanup,true);
assert.equal(probe.ownedTasks,0);assert.equal(probe.boundSessions,0);
run(process.execPath,[cli,'plugin','--profile','firewall-probe','remove','dsh-firewall','--ignore-scripts']);
const removed=JSON.parse(readFileSync(manifestPath,'utf8'));assert.ok(!removed.dsh.profile.bundles.includes('dsh-firewall'));
const after=run(process.execPath,[cli,'--profile','firewall-probe','--dump-config']);assert.ok(!after.includes('dsh-firewall/plugin'));
const path=await writeReport('profile-install',{cliVersion:'0.2.3-alpha.2',isolatedHome:true,installed:true,removed:true,
  tarballSha256:createHash('sha256').update(readFileSync(tarball)).digest('hex'),packedFiles:files,probe},'m3a1');
console.log('隔离原生 profile 安装/卸载验证通过：'+path);
