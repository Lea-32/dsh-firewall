/** 确定性模型替身，用于验证真实 DSH 链路，不评价模型行为。 */
import { brandString } from '@deepseek-ai/dsh-brand';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk, ToolCallId } from '@deepseek-ai/dsh-llm';

/** 一次模型替身响应，可根据 DSH 实际请求生成预设输出。 */
export type ScriptedResponse = readonly StreamChunk[] | ((request: GenerateOptions) => readonly StreamChunk[]);

/** 捕获真实运行时请求，并按有限脚本返回模型流片段。 */
export class ScriptedAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = [];
  private cursor = 0;

  constructor(private readonly script: readonly ScriptedResponse[]) { super(); }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model };
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options);
    const response = this.script[this.cursor++];
    if (response === undefined) throw new Error('Scripted model exhausted; this is an integration failure');
    for (const chunk of typeof response === 'function' ? response(options) : response) {
      options.signal?.throwIfAborted();
      yield chunk;
    }
  }
}

/** 按官方流协议构造完整的合成文本响应。 */
export function textResponse(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ];
}

/** 构造合成工具调用；调用 ID 只用于关联，不作为权限凭证。 */
export function toolResponse(name: string, args: object, id = 'scripted-call'): StreamChunk[] {
  const callId = brandString<ToolCallId>(id);
  const argumentsJson = JSON.stringify(args);
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: argumentsJson },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: argumentsJson } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ];
}
