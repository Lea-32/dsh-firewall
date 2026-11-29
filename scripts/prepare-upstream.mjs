/** 获取固定版本的调研源码，已有不匹配 checkout 保留并报错。 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const lock = JSON.parse(readFileSync(resolve(root, 'versions.lock.json'), 'utf8'));
const sources = [
  { name: 'AI-Infra-Guard', url: lock.aig.repository, commit: lock.aig.commit, sparse: lock.aig.assessmentPath },
  ...process.argv.includes('--dsh-source')
    ? [{ name: 'deepseek-harness', url: lock.dsh.repository, commit: lock.dsh.sourceCommit }]
    : [],
];
for (const source of sources) {
  const directory = resolve(root, '.upstream', source.name);
  const git = (args, cwd = directory) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (existsSync(directory)) {
    const actual = git(['rev-parse', 'HEAD']).trim();
    if (actual !== source.commit || git(['status', '--porcelain', '--untracked-files=no']).trim()) {
      throw new Error(`Existing ${source.name} is not a clean locked checkout; preserve it and choose another location manually.`);
    }
  } else {
    mkdirSync(dirname(directory), { recursive: true });
    git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', ...source.sparse ? ['--sparse'] : [], source.url, directory], root);
    if (source.sparse) git(['sparse-checkout', 'set', source.sparse]);
    git(['fetch', '--depth', '1', 'origin', source.commit]);
    git(['checkout', '--detach', source.commit]);
  }
  console.log(`${source.name}: ${source.commit}`);
}
