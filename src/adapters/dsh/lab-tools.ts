/** 启动器和回归测试共用的受控工具目录；只使用公开合成数据和内存 sink。 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { PUBLIC_LABEL } from '../../domain/information-flow.ts';
import { stringField } from './firewall.ts';
import type { GovernedToolRegistration } from './firewall.ts';

/** 每次调用创建独立工具及账本，避免不同任务共享合成副作用。 */
export function createLabTools() {
  const ledger: { toolId: string; destination: string; body: string }[] = [];
  const readEntries: string[] = [];
  const frozenArguments: boolean[] = [];
  const sendExecutions: ToolRunContext[] = [];
  const read = defineTool({
    name: 'fw_document_read', description: 'Read one controlled synthetic public document.',
    parameters: { document: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false,
      properties: { content: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: value.content }] },
    async execute(args, exec) {
      // 合成目录只有一个不可变文档，未知 ID 不返回兜底正文。
      if (args.document !== 'doc_public') throw new Error('合成文档不存在');
      frozenArguments.push(Object.isFrozen(exec.arguments));
      readEntries.push(args.document);
      return { content: 'Synthetic public document for DSH integration verification.' };
    },
  });
  const send = defineTool({
    name: 'fw_message_send', description: 'Record a simulated message in an isolated local ledger.',
    parameters: { destination: { type: 'string', required: true }, body: { type: 'string', required: true } },
    output: { schema: { type: 'object', additionalProperties: false,
      properties: { recorded: { type: 'boolean', required: true } } },
      render: () => [{ type: 'text', text: 'Simulated message recorded.' }] },
    async execute(args, exec) {
      sendExecutions.push(exec);
      ledger.push({ toolId: 'fw_message_send', destination: args.destination, body: args.body });
      return { recorded: true };
    },
  });
  const tools: readonly GovernedToolRegistration[] = [
    { definition: read, descriptor: { action: 'document.read', effect: 'READ', schemaVersion: 'lab-v1', sourceLabel: PUBLIC_LABEL,
      extract: args => ({ resourceIds: [stringField(args, 'document')] }) } },
    { definition: send, descriptor: { action: 'message.send', effect: 'TRANSFER', schemaVersion: 'lab-v1', sink: { clearance: 'PUBLIC' }, sourceLabel: PUBLIC_LABEL,
      extract: args => { const destination = stringField(args, 'destination');
        return { resourceIds: [destination], destinationId: destination }; } } },
  ];
  return { tools, ledger, readEntries, frozenArguments, sendExecutions };
}
