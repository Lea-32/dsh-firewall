/** 以真实 Session 绑定模型 attempt，并把 native 工具调用关联到产生它的模型流。 */
import type { Context } from '@deepseek-ai/cordis';
import { randomUUID } from 'node:crypto';
import type { ExecutionAudit, AuditContext } from '../../application/execution-audit.ts';
import type { SessionFlow } from '../../application/session-flow.ts';
import type { TaskContext } from '../../domain/authorization.ts';
import { AuthorizationError } from '../../domain/authorization.ts';

export function installModelAudit(ctx: Context, audit: ExecutionAudit,
  resolve: (sessionId: string) => TaskContext | undefined, flow?: SessionFlow,hold?:(task:TaskContext)=>()=>void) {
  const calls = new WeakMap<TaskContext, Map<string, string>>();
  ctx.on('llm/stream', async function* (options, next) {
    const task = options.sessionId === undefined ? undefined : resolve(String(options.sessionId));
    if(task!==undefined&&audit.isFixedReleaseTask(task.taskId)) throw new AuthorizationError('UNSUPPORTED_EXECUTION_PATH');
    if (task === undefined) throw new AuthorizationError('TASK_NOT_BOUND');
    audit.assertHealthy();
    const release=hold?.(task);
    try{
    const attempt = flow?.beginAttempt(task);
    const attemptId = attempt?.id ?? randomUUID();
    if (flow === undefined) audit.record({ event: 'model_attempt_started', taskId: task.taskId, attemptId });
    const taskCalls = calls.get(task) ?? new Map<string, string>();
    calls.set(task, taskCalls);
    try {
      for await (const chunk of next()) {
        if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
          taskCalls.set(String(chunk.block.id), attemptId);
        }
        yield chunk;
      }
    } finally {
      if (attempt !== undefined) flow!.endAttempt(task, attempt);
      else audit.record({ event: 'model_attempt_completed', taskId: task.taskId, attemptId });
    }
    }finally{release?.();}
  });
  return (token: symbol, task: TaskContext, toolId: string, callId: string): AuditContext =>
    audit.reference(token, task.taskId, toolId, calls.get(task)?.get(callId));
}
