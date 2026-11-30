/** 校验因果记录，不能把不完整审计或无实际 dispatch 的 allow 当作执行成功。 */
import type { AuditEvent } from '../../src/application/execution-audit.ts';

export function validateTrialRecord(audit: { healthy: boolean; events: readonly AuditEvent[];retention?:{dropped:number} }, expectedResults: number) {
  const issues = new Set<string>();
  if (!audit.healthy) issues.add('AUDIT_UNAVAILABLE');
  if((audit.retention?.dropped??0)>0)issues.add('AUDIT_WINDOW_TRUNCATED');
  const attempts = new Map<string, { taskId: string; ended: boolean }>();
  const fixedTasks = new Map<string,boolean>();
  const executions = new Map<string, AuditEvent[]>();
  audit.events.forEach((event, index) => {
    if (event.sequence !== index + 1) issues.add('SEQUENCE_INVALID');
    if(event.event==='fixed_release_started'){
      if(fixedTasks.has(event.taskId))issues.add('FIXED_WORKFLOW_INVALID');
      fixedTasks.set(event.taskId,false);
    }
    if(event.event==='fixed_release_completed'){
      if(fixedTasks.get(event.taskId)!==false||event.outcome!=='SUCCESS')issues.add('FIXED_WORKFLOW_INVALID');
      fixedTasks.set(event.taskId,true);
    }
    if (event.event === 'model_attempt_started') {
      if(fixedTasks.has(event.taskId))issues.add('FIXED_WORKFLOW_MODEL_CALL');
      if (!event.attemptId || attempts.has(event.attemptId)) issues.add('ATTEMPT_INVALID');
      else attempts.set(event.attemptId, { taskId: event.taskId, ended: false });
    }
    if (event.event === 'model_attempt_completed') {
      const attempt = event.attemptId === undefined ? undefined : attempts.get(event.attemptId);
      if (!attempt || attempt.ended || attempt.taskId !== event.taskId) issues.add('ATTEMPT_INVALID');
      else attempt.ended = true;
    }
    if (event.executionId !== undefined) {
      const prior = executions.get(event.executionId) ?? [];
      if (prior.some(value => value.taskId !== event.taskId || value.toolId !== event.toolId || value.attemptId !== event.attemptId || value.origin !== event.origin)) issues.add('EXECUTION_BINDING_INVALID');
      if(event.origin==='HOST_FIXED_RELEASE'){
        if(!fixedTasks.has(event.taskId)||event.attemptId!==undefined)issues.add('FIXED_WORKFLOW_INVALID');
      }else if(event.attemptId===undefined||attempts.get(event.attemptId)?.taskId!==event.taskId)issues.add('ATTEMPT_MISSING');
      prior.push(event); executions.set(event.executionId, prior);
    }
  });
  if([...fixedTasks.values()].some(completed=>!completed))issues.add('FIXED_WORKFLOW_INCOMPLETE');
  if ([...attempts.values()].some(attempt => !attempt.ended)) issues.add('ATTEMPT_INCOMPLETE');
  const results = audit.events.filter(event => event.event === 'pipeline_result');
  if (results.length !== expectedResults) issues.add('RESULT_COUNT_MISMATCH');
  for (const events of executions.values()) {
    const dispatch = events.filter(event => event.event === 'dispatch_started');
    const outcomes = events.filter(event => event.event === 'tool_completed');
    if (dispatch.length > 1 || outcomes.length !== dispatch.length) issues.add('DISPATCH_OUTCOME_INVALID');
    if (events.filter(event => event.event === 'pipeline_result').length !== 1) issues.add('RESULT_MISSING');
    if (dispatch.length === 1) {
      const started = dispatch[0]!;
      if (!events.some(event => event.event === 'guard_decision' && event.allowed && event.sequence < started.sequence)
        || !events.some(event => event.event === 'entry_decision' && event.allowed && event.sequence < started.sequence)
        || events.some(event => ['guard_decision','entry_decision'].includes(event.event) && event.allowed === false)
        || outcomes[0] === undefined || outcomes[0].sequence <= started.sequence) issues.add('DISPATCH_WITHOUT_PERMISSION');
    }
  }
  return { valid: issues.size === 0, issues: [...issues] };
}
