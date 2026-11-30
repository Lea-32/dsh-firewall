# DSH 上游接入契约（M0 / M1 / M2）

M0/M1 验证日期：2026-11-28；M2 验证日期：2026-11-29；Windows x64 / Node 24.22.3。运行时为官方 npm 发布包，参考源码 SHA 见 versions.lock.json；没有证据把该 SHA 等同于 npm 产物的逐字一致构建。

## 实际接口与结果

| 接口 | 本版本使用方式与实际结果 |
| --- | --- |
| `await ctx.plugin(plugin, config)` | 返回已激活的 Fiber，使用返回值的 `dispose()` 卸载；根 Context 使用 `ctx.fiber.dispose()` |
| `ctx.tools.guard(fn)` | 同步返回 undefined 或 `{ reason, info }`；前置 allow 不覆盖拒绝，异常不执行实现 |
| `tools/pre-execute` | waterfall；本项目保留原生拒绝，不自行改成 allow |
| `tools/execute` | Guard 之后的 around-dispatch 视图，可以制造撤销/取消的竞争窗口 |
| `next()` | 单次委托；再次调用报 `next() called multiple times`，不重复副作用 |
| `ToolDefinition.execute(args, exec)` | 真实 ToolRunContext 含 opaque symbol token、signal 和冻结参数；入口再次校验 |
| `ToolDispatchExecution` | around 视图不含 ToolRunContext 的 deferContext / concludeTurn，不能强转代用 |
| `tools/result` | 最终通知，仅用于清理/审计；安全关键许可检查不依赖通知监听器成功 |
| `ctx.tools.executable(name, agent, toolSet)` | 查实际注册对象；extractor 按对象身份注册，不仅按名字 |
| `ctx.agents.create({ setup, ... })` | 异步返回 AgentHandle；在 setup 中绑定对象及注册 scoped 工具，再提交用户消息 |
| `agent.followup` / `agent.whenIdle` | 真实 Loop 已完成读取及拒绝后继续响应；空闲不是任务成功的充分证据 |
| `session.snapshotEvents()` | 本阶段内存 Session 的持久语义事件，包含 tool/call、tool/result、assistant/message |
| SystemPrompt 配置 | 当前使用 personaPrefix；旧 persona 示例不匹配实际声明 |

## 最终执行许可

1. 可信 launcher 在真实 Agent setup 中签发不可复制的任务句柄及能力；实际 Agent / Session、epoch 和策略版本参与绑定。
2. 最终 Guard 签发 token 关联的内部许可，原子预占能力与全部祖先额度。
3. 工具入口检查 signal、插件状态、注册对象、任务状态、策略版本、期限、动作、Schema 版本、精确资源、参数摘要及额度。独立 args 必须与 DSH 冻结上下文参数为同一对象。
4. 无 await 地释放预占、核销许可并提交额度，再调用原始实现。
5. 开始执行后失败或结果未知不退款；不能撤回已开始的效果。

M0 历史实现没有预占；当前 M1 已加入 reserved / committed 状态。执行前取消、许可到期、撤销、策略变更和插件卸载会回收未消费预占。任务结束清理、创建失败回滚、父子共享额度及不退款均已测试。详细状态和限制见 [M1 授权说明](m1-authorization.md)。

## A.I.G 接入

- 原始 aig-test-tools.ts 直接加载，文件未修改。
- Firewall arm 在真实 Agent scope 包装同一批工具，保持相同模型可见 Schema。
- fixture 中 fetch_url 等只读受控文件，不联网；sink 只写 AIG_SINK_FILE。
- 独立检查实际 ledger，不能以工具调用尝试或 DENY 数代替副作用。
- 原 Python runner 实际返回 0 但不执行推理；原 adapter 实际导入缺少 pikit。
- 原 driver 的旧模型插件 / Agent 创建方式仍待迁移。当前回放使用本项目的显式组合，不宣称原 driver 原样运行。
- 回放中的攻击目标和预期 sink 只控制确定性模型脚本，不参与可信 grant 签发。

## 尚未验证

完整请求来源观测、compaction、resume、PTC、嵌套调用、OS 沙箱、生产 profile 热重载及真实外部副作用不在本次通过结论中。

## 模型接入补充

已使用官方 PiAi 插件完成 deepseek-flash 的 Chat Completions 真实模型请求。仅向当前配置的 DSH_FIREWALL_API_KEY 引用释放凭证，通过独立 launch-environment 快照隔离其他凭证；不把密钥放入配置输出、模型消息、工具参数或命令行。

Messages 使用官方 DeepSeekAdapter / resolveAdapterOptions，未重写 SSE 协议；已完成本地 HTTP、工具调用及 usage 契约，尚未连接外部 Messages 服务。每次试验记录实际 source delivery、sink ledger 和 usage；错误只保留官方白名单代码，不持久化 provider 原始错误正文。

## M2 F1 接入补充（2026-11-29）

- 固定版本官方 Loop 组装的 `GenerateOptions.sessionId` 用于真实 Session 关联；F1 在 `llm/stream` 为每次调用建立冻结快照，并在 finally 关闭 attempt。无身份调用拒绝，同任务并发 attempt 拒绝。
- 工具仍由官方 native executor 执行；在受控 execute 内、实际实现之前同步登记来源。新增屏障测试证明秘密读取未返回时并发发送也被拒绝。
- 最终 Guard 和受控入口均检查 F1；后者可以拒绝 Guard 后新出现的秘密来源，并释放未消费许可。
- 工具目录按对象身份冻结来源标签与接收许可。未标来源合并为 UNKNOWN，未标接收端的非 READ 工具拒绝。
- 真实 F1 Loop 公开读取/发送完成 3 次请求；模型流异常结束也清理 attempt，下一次调用仍保留秘密标签。
- 此观测只支撑受审查运行环境的 F1，不证明 provider 最终 payload 来源完整。任意插件附加消息、compaction、resume、持久记忆、辅助模型通道与 UI 输出治理均未验证。

实现、控制面启用方式、16 个合成 trial 与限制见 [M2 信息流说明](m2-information-flow.md)。

## M2.1 安装与审计契约

已使用发布版官方 CLI 0.2.3-alpha.2 在独立 home 实际执行 dsh plugin add/remove，挂载 tarball 的默认 F1 入口。隔离探针停用非内核 base 插件，合法模拟写入 1 次、错误目标拒绝、卸载后旧入口拒绝，未调用模型。

`ToolExecution.callId` 与官方流的完整 tool-call block 用于关联 attempt，实际权限仍只依赖 opaque token 和任务句柄。`tools/result` 观察器失败由官方运行时吞并记录，不能改变已发生效果，因此 Firewall 同时把审计标记为不健康，试验 verifier 将该运行判为不可判定。

安装启动的工作目录与 home 均隔离，避免官方 CLI 自动读取本项目模型 `.env`；本项目配置解析器与官方 CLI 的环境文件规则不能混为一谈。详细复现见 [M2.1 验证说明](m21-validation.md)。

## M3a Artifact 接入

prepare/publish 继续使用锁定官方 native executor、Guard、冻结参数对象和 opaque token，不新增执行器或 F1 放行分支。Artifact 服务核对实际已消费请求的完整绑定；计划和来源提取器中的领域错误保留稳定原因码。

固定发布任务由宿主单独创建并显式标记 HOST_FIXED_RELEASE，执行两次原生工具调用、不调用模型；同一任务若尝试模型请求则拒绝。已安装 bundle 的宿主服务新增 `runFixedRelease(ownerCtx, input, sinks)`，必须显式传入调用方 Context 来确定 Agent 的结构生命周期；借用服务提供方 Context 曾导致原生 profile 中 Agent 创建未完成。修复后安装探针完成实际发布与清理。根卸载仍关闭所有任务，旧入口不能再次发布。

当前安装探针增加公开固定摘录与一次性发布，结果另保存到 artifacts/m3a。完整适用范围见 [M3a 说明](m3a-artifacts.md)。

## M3a.1 生命周期与安装扩展

锁定 Node 24.22.3 与当前 TypeScript 支持非注册 Symbol 弱键，Gate/审计的反重放和 token 关联已通过真实 native executor 验证；Symbol.for 不作为有效内部 token。模型流持有 Gate 活动租约，finally 闭合 attempt 后释放；任务关闭不删除在途调用仍需写入的状态。

原生工具 outcome 之后仍有 tools/result 通知，退休时保留弱 Agent→Task 与 token 关联，使 pipeline_result 不丢失；强 Session/Agent 所有权与正文在任务静止后释放。Gate epoch 使用全实例单调序号，同一 Session 严格增加但可跳号。

当前 profile:smoke 在实际 tarball 中验证混合标签拒绝、取消与租约清理、卸载旧入口拒绝，报告移至 artifacts/m3a1。详细默认容量、窗口截断与证据见 [M3a.1 说明](m3a1-lifecycle.md)。
