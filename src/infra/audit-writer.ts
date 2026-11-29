/** 实验用同步 JSONL：独占新建、有限权限、完整写入；不负责长期日志轮转或恢复。 */
import { openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import type { AuditEvent } from '../application/execution-audit.ts';

export function createAuditWriter(path: string) {
  const fd = openSync(path, 'wx', 0o600);
  let closed = false;
  return {
    write(event: Readonly<AuditEvent>): void {
      if (closed) throw new Error('审计文件已关闭');
      const bytes = Buffer.from(JSON.stringify(event) + '\n', 'utf8');
      let offset = 0;
      while (offset < bytes.length) {
        const count = writeSync(fd, bytes, offset, bytes.length - offset);
        if (count <= 0) throw new Error('审计写入未完成');
        offset += count;
      }
      fsyncSync(fd);
    },
    close(): void { if (!closed) { closed = true; closeSync(fd); } },
  };
}
