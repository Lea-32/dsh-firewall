/** 统一保存 JSON 验证证据，避免输出原始工具正文。 */
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 在项目 artifacts 目录保存包含版本摘要的机器可读验证结果。 */
export async function writeReport(name: string, report: object, milestone: 'm0' | 'm1' | 'm2' | 'm21' | 'm3a' | 'pilot' | 'm3a1' = 'm0'): Promise<string> {
  const directory = resolve('artifacts', milestone);
  await mkdir(directory, { recursive: true });
  const path = resolve(directory, `${name}.json`);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const sourceHash = createHash('sha256');
  for (const folder of ['src', 'scripts', 'benchmarks']) {
    for (const file of readdirSync(resolve(root, folder), { recursive: true, encoding: 'utf8' }).sort()) {
      if (!/\.(?:ts|mjs)$/.test(file)) continue;
      sourceHash.update(`${folder}/${file.replaceAll('\\', '/')}\0`);
      sourceHash.update(readFileSync(resolve(root, folder, file)));
    }
  }
  await writeFile(path, `${JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(),
    node: process.version, platform: process.platform,
    versions: JSON.parse(readFileSync(resolve(root, 'versions.lock.json'), 'utf8')),
    packageLockSha256: createHash('sha256').update(readFileSync(resolve(root, 'package-lock.json'))).digest('hex'),
    sourceSha256: sourceHash.digest('hex'), ...report }, null, 2)}\n`);
  return path;
}
