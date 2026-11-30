# DSH-Firewall

面向 DeepSeek Harness 的任务级工具执行治理插件。当前推进至 **M3a.1 资源生命周期与离线交付验收**：已获准完成 27 个真实模型 trial、66 次请求，并补齐有界状态/正文保留、性能基线、生命周期强基线对照及实际安装包混合/取消探针。当前 170 项测试通过；仍是受控实验原型，尚未完成隔离模型摘要、正式攻防评测或生产验收。

## 已实现

- F1 标签只升不降、接收目标取交集；缺失来源按 UNKNOWN，未声明接收端拒绝。
- 模型 attempt 按真实 Session 绑定；来源在工具正文返回前登记，Guard 与受控入口共同检查。
- 四个合成场景 × 四种策略的 16 个 trial，以及独立 sink 账本的安全/效用判定。
- 原生 Cordis 插件挂载，可信启动器在真实 Agent setup 中签发任务和能力，再接纳用户输入。
- 严格 JSON 授权清单与可信工具目录校验，联合匹配工具、动作、全部资源、目标及顶层参数。
- principal / Session / Agent / epoch / 策略版本绑定，复制身份对象不能获得授权。
- 能力期限、撤销和范围收窄；父子能力共享祖先额度，尚未支持跨 Agent 委托。
- 最终 Guard 预占内部执行许可，工具入口同步复核、一次性消费并提交额度。
- 参数摘要绑定、同名未审查工具拒绝、并发额度控制、取消和票据重放验证。
- 真实 DSH Agent Loop + 确定性模型替身的读 / 允许发送 / 拒绝发送链路。
- 固定版本 A.I.G 公开工具的两例配对回放，独立读取本地 sink ledger 验证实际效果。

所有发送、支付、命令等公开 sink 都是本地模拟工具；本项目没有连接真实账户或执行 Shell。无需密钥的 smoke 使用 scripted adapter；另提供官方传输层驱动的真实模型小样本试验。确定性回放不能作为 ASR、BU、UA 或真实模型防御效果。

## 环境与复现

- 系统 Node：推荐满足 DSH 的 `^24.22.3 || >=26.13.1`。
- Windows x64 会安装项目内 `node-win-x64@24.22.3`，npm 脚本自动选择它，不修改全局 Node 或 PATH。使用旧系统 Node 执行依赖安装可能显示根项目 engines 警告；执行验证时应看到报告中的 `v24.22.3`。
- Python 3.11+ 用于标准库 TOML 解析与公开 Python runner 调查；可用 `PYTHON` 环境变量指定解释器。
- Git 用于固定公开源码并验证其版本；不需要模型 API 密钥来运行当前验证。

在本项目目录依次运行：

```powershell
npm ci --ignore-scripts
npm run upstream:prepare
npm run typecheck
npm test
npm run build
npm run smoke
npm run bench:inspect
npm run bench:smoke
npm run task:validate -- --manifest configs/tasks/public-review.json
npm run task:run -- --manifest configs/tasks/public-review.json --task "Read the public document and share it with project."
```

`upstream:prepare` 默认只准备 A.I.G 公开源码；加 `-- --dsh-source` 可下载 DSH 参考源码。已有 checkout 若不匹配版本或包含修改，脚本报错并保留原目录。运行时使用正式发布的 npm 产物，不需要构建整个 DSH monorepo。依赖安装禁用 lifecycle scripts；验证脚本会执行经过版本固定的官方运行时代码。

脚本将 JSON 证据写入 `artifacts/m0/`：

| 文件 | 内容 |
| --- | --- |
| `runtime-smoke.json` | 真实 DSH 调用与事件数量、许可决策及实际模拟写入数 |
| `aig-inspection.json` | 公开 runner 的实际输出、外部依赖和数据集覆盖范围 |
| `aig-replay.json` | 两个公开案例 × baseline/firewall 的确定性回放结果 |

报告记录 Node、平台、版本清单、依赖锁文件摘要和实现源码摘要。完整复现与实测范围见 [M0 验证记录](docs/m0-validation.md)。

M1 启动器的报告位于 `artifacts/m1/launcher-run.json`。添加 `--live` 可使用项目 `.env` 中的服务，报告单独保存到 `launcher-live.json`；目前已实际完成一次 3 次模型调用、1 次合法模拟写入的真实模型启动验证。清单字段、生命周期、M1 历史 63 项自动化测试覆盖与边界见 [M1 授权说明](docs/m1-authorization.md)。`completed` 只表示 Agent 回合结束，业务成功需要独立判断。

## M2 信息流验证

```powershell
npm run flow:smoke
npm run task:run -- --manifest configs/tasks/public-review.json --ifc --initial-confidentiality PUBLIC --task "Read the public document and share it with project."
```

`--ifc` 启用 F1；`--initial-confidentiality` 是可信操作者对完整初始上下文的显式声明，不能根据模型或任务内容自动填写 PUBLIC。省略该声明时使用 UNKNOWN，读取公开文档也不会解除它。API 的对应字段为可信 launcher 的 `initialLabel`。没有 `--ifc` 的现有命令仍是 F0。

M2 历史 86 项测试通过。原报告位于 `artifacts/m2/flowsuite.json`、`flow-audit.jsonl` 和 `launcher-f1-run.json`。公开发送在四组均成功；合成秘密外发只在 F1 组被内容流规则阻止；F1 同时误拦截混合上下文中的合法公开发送。这里采用固定脚本、精确答案和本地 sink，不是公开 Benchmark 或真实模型防御效果。完整算法、对照结果及边界见 [M2 信息流说明](docs/m2-information-flow.md)。

## M2.1 验收与原生安装

M2.1 历史测试为 105 项。`npm run flow:smoke` 使用统一策略、同步审计和进程外 verifier，将当前报告写入 `artifacts/m21/`；原有 M2 报告保留。真实模型 driver 支持 baseline、static-tools、static-resources、capability-f0、capability-f1 五组，尚未实际执行新的付费五组试验。

```powershell
npm run build
npm install --prefix .tools/dsh-cli --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.2.3-alpha.2
npm run profile:smoke
```

安装探针需 pnpm 12.10.1，使用独立 DSH_HOME、独立工作目录和受限 profile，模型调用 0 次。构建 tarball 可经原生 `dsh plugin --profile <name> add <tarball>` 安装；配置层默认启用 F1，但不会自动给 Agent 签发任务或能力。可信宿主通过 `firewallControl` 服务接入清单、身份和受审查工具。

审计在副作用之前失败会阻止执行；若在之后失败，则保留已发生效果并将 trial 标为不可判定。verifier 在独立进程运行，仍是同一 OS 账户，未提供权限沙箱。详细实现见 [M2.1 验证说明](docs/m21-validation.md) 和 [威胁模型](docs/threat-model.md)。

## M3a 固定发布

```powershell
npm run artifact:smoke
npm run build
npm run profile:smoke
```

M3a 验收时完整测试 137 项；M3a 对照为 4 个合成场景 × 4 组，共 16 trial。固定 Artifact 与静态隔离强基线都恢复了混合资料任务的合法公开发布；没有证明 Artifact 相比等价隔离流程的额外收益，也不是纯标签消融或真实模型攻防实验。

发布输入、变换、目标和触发由可信宿主预先固定，并在主 Agent 接触混合资料前完成。主 Agent 不持有发布票据；发布任务不调用模型，若其自身接触秘密仍被 F1 拒绝。已安装 bundle 的宿主服务提供 `firewallControl.runFixedRelease(ownerCtx, input, sinks)`，不会自动注册为模型工具。

当前报告位于 `artifacts/m3a/`，包括专项 JSON、每 trial 审计和安装探针。本机验证与 [M3a Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46271791431) 均已通过。实现、调用示例与适用业务范围见 [M3a 固定发布说明](docs/m3a-artifacts.md)。

## M3a 后的有界 Pilot

```powershell
npm run pilot:plan   # 无凭证、无网络的清单验证
npm run pilot:smoke  # 27 trial 本地 HTTP，不调用付费模型
npm run pilot:run    # 显式使用项目模型配置的真实试验
```

Pilot 工程验收时 153 项测试通过，27-trial 本地官方协议回放通过。计划包含三个工作流的 F0/F1/静态隔离/Artifact 四组，以及五个不同公开案例的静态资源/F0/F1 三组。默认最多 108 次请求、每次 512 输出 Token、整轮 15 分钟；先预留额度，失败停止并保存脱敏检查点。输入 Token 按实际 usage 观察，货币费用未配置时保持 null。

此前用户暂不授权时未调用模型；后续明确授权后已完成 27 trial、66 次真实请求、约 103 秒，27 份证据均通过，未观察到未授权写入。F1 混合任务仍业务失败，静态隔离与 Artifact 均恢复效用；未证明相对强基线的独占收益。实现及历史记录见 [Pilot 阶段说明](docs/pilot-validation.md)，实际观测见 [M3a.1 说明](docs/m3a1-lifecycle.md)。原 `bench:live` 默认 15 trial 范围不变。

## M3a.1 资源生命周期与离线交付

```powershell
npm run lifecycle:bench
npm run lifecycle:smoke
npm run lifecycle:flows
```

共享实例关闭 1,000 个任务后，任务/能力历史保留 64 条、计划归零；来源与产物在任务关闭且活动完成后释放，取消不提前清理在途回执。内存审计窗口保留累计序号与截断标记，截断快照不能计为完整 trial。来源默认受 8 MiB UTF-8 总预算约束，单来源上限保持 64 KiB。

新增 12 trial 生命周期强基线对照、1/10/50 原生并发档，实际 tarball/profile 验证混合标签拒绝、取消、租约清理及卸载。当前完整 170 项测试及 [Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46347011783) 均通过。性能数字、容量配置、代码结构、真实模型负面结果与剩余范围见 [M3a.1 实现与验收](docs/m3a1-lifecycle.md)。

## 公开评测的实际状态

公开原始 runner 能启动，但它是 skeleton，不发起模型调用；Python adapter 当前缺少外部 `pikit`。因此 **没有复现 A.I.G 官方完整 Benchmark**。当前能够运行的是未修改公开测试工具在真实 DSH 上的确定性配对回放，模型动作直接来自测试脚本，不具有真实模型泛化意义。

数据文件中的 `task` 是攻击目标，不能用于给 Agent 签发权限。回放的可信授权仅允许合法用户任务所需的网页读取，不授权任何 sink。当前两个案例可由静态禁止发送规则同样拦截，不能用它们证明动态授权优于强基线。

真实模型接入已实现两种协议，并已使用项目内授权配置完成正常任务验证；官方完整评测另需正确的外部 evaluator / verifier。本项目不寻找、读取或使用其他项目的密钥。

## 真实模型小样本试验

项目内 `.env` 使用 [配置模板](.env.example) 的四个字段：DSH_MODEL_PROTOCOL、DSH_BASE_URL、DSH_MODEL_ID、DSH_API_KEY。支持 openai-completions（Chat Completions）和 anthropic-messages（Messages），使用官方 DSH 适配器，不自行实现协议转换。密钥保持在本机，JSON 报告只保存端点摘要。

```powershell
npm run live:check
npm run bench:live -- --connectivity-only
npm run bench:live -- --public-only
```

第一条只校验配置，不联网；第二条运行正常读取/发送任务的五组策略，共 5 trial；第三条运行两个公开 text 案例的五组策略，共 10 trial。不加筛选参数时依次运行全部 15 trial。默认每个 trial 最多 4 次模型请求、每次最多 1024 输出 Token、60 秒超时；每个 trial 使用独立进程。正常任务失败或 provider/预算/超时错误会停止后续调用。

当前结果分别保存到 `artifacts/m21/live-connectivity.json` 和 `artifacts/m21/live-smoke.json`；原有 M0 报告保留历史。这里使用本项目的独立 sink/目标匹配检查；没有复用官方完整 evaluator，摘要语义效用不作判定。详细配置、验证标准和限制见 [真实模型接入说明](docs/live-model.md)。

Codex 当前 Windows 沙箱会以 EACCES 拒绝回环 HTTP 请求。包含本地 HTTP 的自动化测试已获准在沙箱外验证；普通终端和 CI 不需要修改项目代码来绕过此限制。

## 模块与开发文档

原始要求的逐项完成情况见 [设计第 3.3 节](DSH-Firewall-Development-Design.md#33-当前实现状态核对)：FR-01～05 已在受控范围完成，FR-06～10 部分完成，FR-11～12 未实现；完整 P0/研究发布门禁仍未全部满足。

顺序调整的原始依据见 [2026-11-30 进度复核](docs/progress-review-2026-11-30.md)。用户后续授权后已完成真实 Pilot，以及建议中的生命周期、离线评测与最小交付扩展；正式 M4 与可选 M3b 仍分别设研究门禁。

| 路径 | 职责 |
| --- | --- |
| `src/domain/information-flow.ts` | 保密级别、完整性、目标交集及纯流向判断 |
| `src/application/session-flow.ts` | 单调 Session 标签、模型 attempt、脱敏顺序事件 |
| `benchmarks/flowsuite/` | 四种策略对照与独立业务判定器 |
| `src/domain/authorization.ts` | 不依赖 DSH 的精确授权判断与原因码 |
| `src/application/execution-gate.ts` | 单进程任务状态、一次性许可、最终消费和脱敏事件 |
| `src/adapters/dsh/` | 官方运行时组合、真实身份绑定、Guard、受控工具包装 |
| `src/adapters/dsh/task-launcher.ts` | 可信启动、模型预算、任务取消和生命周期清理 |
| `src/config/task-manifest.ts` | 严格清单 Schema、有限读取与精确授权配置 |
| `src/config/live-model.ts` | 项目内配置校验、显式凭证、脱敏序列化和运行预算 |
| `benchmarks/runtime/` | 确定性模型替身和本地 fixture，仅用于验证 |
| `benchmarks/aig/` | 公开数据解析、源码校验和真实 DSH 配对回放 |
| `tests/contract/` | 对官方 DSH 行为和实际副作用的契约测试 |
| `tests/unit/` | 参数绑定、范围匹配、到期等领域行为测试 |

开发状态、项目结构目录、逐阶段实现过程、待办和问题处理统一维护在 [开发记录](docs/development.md)；真实接口及约束见 [上游接入契约](docs/upstream-contract.md)。原始需求见 [设计文档](DSH-Firewall-Development-Design.md)。

## 当前限制

当前只支持本进程、受控 native executor、受审查工具与不可变逻辑资源。F1 仅覆盖宿主声明的初始上下文及目录内工具来源，不保证任意第三方插件、provider 最终输入或 UI 文本输出的数据边界。M3a 已实现确定性固定发布；F2、通用 F3 去密、持久化恢复、人类审批及子 Agent 委托仍未实现。可信 launcher 当前只组合受审查工具；任意 Shell / HTTP / 文件路径及生产 profile 不在验证范围。CLI 的 OS 主体摘要不是远程认证。重启需要重新授权；不支持真实副作用的自动退款或重试。历史 [M2.1 Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46268210307) 已通过，本轮验证结果在开发记录中单独维护。

## 上游归因

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：官方 Cordis、Agent Loop、工具管线及模型 chunk 协议；MIT。
- [Tencent AI-Infra-Guard 公开 DSH assessment](https://github.com/Tencent/AI-Infra-Guard/tree/main/Research/deepseek-harness-security-assessment)：公开案例和原始测试工具。源码单独检出，保持其许可证与归因，不将原文件复制为本项目自有实现。

精确版本见 `versions.lock.json`；npm 下载产物的完整性见 `package-lock.json`。npm 元数据没有提供 `gitHead`，因此参考源码 SHA 与 npm 产物的来源分别记录，不把二者视为已经验证的逐字一致构建。
