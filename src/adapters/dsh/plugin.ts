/** 可安装 Cordis 入口：默认启用 F1，仅提供宿主控制面，不自动签发任何能力。 */
import type { Context } from '@deepseek-ai/cordis';
import { z } from 'zod';
import { ExecutionGate } from '../../application/execution-gate.ts';
import { SessionFlow } from '../../application/session-flow.ts';
import { ArtifactReleaseService } from '../../application/artifact-release.ts';
import type { ReleaseSink } from '../../application/artifact-release.ts';
import { FixedReleaseLauncher } from './fixed-release-launcher.ts';
import type { FixedReleaseInput } from './fixed-release-launcher.ts';
import { DshFirewall } from './firewall.ts';

export const name = 'dsh-firewall-bundle';
export const inject = ['tools','llm'];
export const Config = z.strictObject({ mode: z.enum(['F0','F1']).default('F1') });
export type Config = z.infer<typeof Config>;

export async function apply(ctx: Context, config: Config): Promise<void> {
  const controller = new DshFirewall(new ExecutionGate(), config.mode === 'F1' ? new SessionFlow() : undefined);
  const fiber = await ctx.plugin(controller.plugin);
  // 服务只供可信插件使用；它不进入模型工具目录。卸载立即撤销全部绑定任务。
  ctx.provide('firewallControl', Object.freeze({ controller, dispose: () => fiber.dispose(),
    // 固定发布归属于显式调用方 Context，避免借用提供服务的 Fiber；不会成为模型工具。
    runFixedRelease: (ownerCtx: Context, input: FixedReleaseInput, sinks: readonly ReleaseSink[]) =>
      new FixedReleaseLauncher(ownerCtx, controller, new ArtifactReleaseService(controller.gate, sinks)).run(input),
  }));
}
