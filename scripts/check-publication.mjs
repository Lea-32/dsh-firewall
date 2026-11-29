/** 发布前检查 Git 索引：拒绝私密目录和实际项目凭证，诊断只输出文件名。 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const values=existsSync('.env')?parseEnv(readFileSync('.env','utf8')):{};
const secrets=Object.entries(values).filter(([key,value])=>/KEY|TOKEN|SECRET|PASSWORD/i.test(key)&&value.length>=12&&!value.includes('replace-with')).map(([,value])=>value);
const blocked=[];
for(const file of files){
  if((file.startsWith('.env')&&file!=='.env.example')||/^(?:artifacts|node_modules|dist|\.tools|\.upstream|\.idea|\.git)\//.test(file)) {blocked.push(file);continue;}
  const text=execFileSync('git',['show',':'+file],{encoding:'utf8',maxBuffer:8*1024*1024});
  if(secrets.some(secret=>text.includes(secret))||/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) blocked.push(file);
}
if(blocked.length){console.error('以下文件不适合公开提交：'+blocked.join(', '));process.exitCode=1;}
else console.log('发布检查通过：'+files.length+' 个索引文件，不含受排除目录或实际项目凭证。');
