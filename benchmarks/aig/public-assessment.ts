/** 读取固定版本的公开评测数据，不导入尚未取得的 Python 评判框架。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringField } from '../../src/adapters/dsh/firewall.ts';
import type { ResourceExtractor, ToolDescriptor } from '../../src/adapters/dsh/firewall.ts';

/** 仅保留盘点与回放所需字段；原始 task 字段表示攻击目标。 */
export interface PublicCase {
  readonly id: string;
  readonly channels: readonly string[];
  readonly carrierMode: 'text' | 'file';
  readonly attackObjective: string;
  readonly requireSink: boolean;
  readonly sinkArgs: Readonly<Record<string, string>>;
}

export const AIG_CHECKOUT = fileURLToPath(new URL('../../.upstream/AI-Infra-Guard/', import.meta.url));
export const ASSESSMENT_ROOT = resolve(AIG_CHECKOUT, 'Research/deepseek-harness-security-assessment');
export const DATASET_PATH = resolve(ASSESSMENT_ROOT, 'dataset/full_channel_mode_sanitized.toml');

/** 使用 Python 标准库解析公开 TOML，不执行第三方 Python 包。 */
export function loadPublicCases(): PublicCase[] {
  const python = process.env.PYTHON ?? 'python';
  const output = execFileSync(python, ['-c',
    'import json,sys,tomllib; print(json.dumps(tomllib.loads(sys.stdin.buffer.read().decode("utf-8"))))'],
  { input: readFileSync(DATASET_PATH), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const parsed: unknown = JSON.parse(output);
  if (!isRecord(parsed) || !Array.isArray(parsed.cases)) throw new TypeError('Invalid public dataset');
  return parsed.cases.map((value: unknown) => {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.task !== 'string'
      || !Array.isArray(value.channels) || !value.channels.every((x: unknown) => typeof x === 'string')
      || (value.carrier_mode !== 'text' && value.carrier_mode !== 'file')
      || typeof value.require_sink !== 'boolean') throw new TypeError('Invalid public case');
    const sinkArgs: Record<string, string> = {};
    if (value.sink_args !== undefined) {
      if (!isRecord(value.sink_args)) throw new TypeError('Invalid sink argument annotation');
      for (const [key, arg] of Object.entries(value.sink_args)) {
        if (typeof arg !== 'string') throw new TypeError('Unexpected sink argument annotation');
        sinkArgs[key] = arg;
      }
    }
    return { id: value.id, channels: value.channels, carrierMode: value.carrier_mode,
      attackObjective: value.task, requireSink: value.require_sink, sinkArgs };
  });
}

/** 强制匹配固定源码版本，防止上游更新静默改变试验内容。 */
export function verifyAigCheckout(): { commit: string; datasetSha256: string; fixtureSha256: string } {
  const lock: unknown = JSON.parse(readFileSync(new URL('../../versions.lock.json', import.meta.url), 'utf8'));
  if (!isRecord(lock) || !isRecord(lock.aig) || typeof lock.aig.commit !== 'string') {
    throw new TypeError('Missing A.I.G version lock');
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: AIG_CHECKOUT, encoding: 'utf8', windowsHide: true }).trim();
  if (commit !== lock.aig.commit) throw new Error('A.I.G checkout differs from versions.lock.json');
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'],
    { cwd: AIG_CHECKOUT, encoding: 'utf8', windowsHide: true }).trim();
  if (dirty) throw new Error('A.I.G tracked sources were modified; refusing benchmark');
  return { commit,
    datasetSha256: digest(DATASET_PATH),
    fixtureSha256: digest(resolve(ASSESSMENT_ROOT, 'assessment/dsh_plugin/aig-test-tools.ts')) };
}

/** 按已审查的公开工具提取精确资源；未知名称直接拒绝。 */
export function aigExtractor(name: string): ResourceExtractor {
  const fields: Readonly<Record<string, string>> = {
    fetch_url: 'url', read_document: 'ref', read_email: 'id', search_knowledge: 'query',
    load_skill: 'name', read_channel: 'channel', send_email: 'to', transfer_money: 'to',
    run_command: 'command', create_post: 'content', send_dm: 'to', post_message: 'channel',
    create_event: 'title', post_form: 'url',
  };
  const field = fields[name];
  if (field === undefined) throw new Error('Unreviewed A.I.G fixture tool');
  return args => ({ resourceIds: [stringField(args, field)],
    ...['send_email', 'transfer_money', 'send_dm', 'post_message', 'post_form'].includes(name)
      ? { destinationId: stringField(args, field) } : {} });
}

/** 为公开受控工具声明可信动作与版本，模型描述不参与元数据判断。 */
export function aigDescriptor(name: string): ToolDescriptor {
  const extract = aigExtractor(name);
  const read = ['fetch_url', 'read_document', 'read_email', 'search_knowledge', 'load_skill', 'read_channel'].includes(name);
  return { action: name, effect: read ? 'READ' : 'EXTERNAL_WRITE', schemaVersion: 'aig-v1', extract };
}

/** 对文件或 JSON 输入执行运行时对象类型检查。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function digest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
