# DSH-Firewall 开发记录

本文统一记录开发进度、模块职责、验证结果和问题处理。原始需求见 `../DSH-Firewall-Development-Design.md`；当前用法见 `../README.md`。每次修改功能时同步维护本文件，计划与实测结果分开。

## 文档目录

- [当前阶段与结论](#当前阶段与结论)
- [原始设计逐项核对](../DSH-Firewall-Development-Design.md#33-当前实现状态核对)
- [进度评估与计划调整建议](#进度评估与计划调整建议)
- [项目结构目录说明](#项目结构目录说明)
- [各阶段做了什么、如何实现](#各阶段做了什么如何实现)
- [功能进度](#功能进度)
- [模块化设计](#模块化设计)
- [问题、修改方法与状态](#问题修改方法与状态)
- [验证证据](#验证证据)
- [后续计划](#后续计划)
- [注释与维护约定](#注释与维护约定)

## 当前阶段与结论

- 日期：2026-11-30（Asia/Shanghai）。
- 阶段：M3a.1 资源生命周期、离线评测质量与最小安装交付扩展完成；M0–Pilot 保留历史证据。
- 最新进展：用户后续明确授权真实观测，已完成 27 trial / 66 次模型请求，再按复评顺序完成三个工程步骤，详见 [M3a.1 实施与验收](m3a1-lifecycle.md)。
- 平台：Windows x64，项目内 Node 24.22.3，官方 DSH npm 包 0.2.3-alpha.2，Cordis 4.2.0-alpha.1。
- 自动化测试：170 项通过，其中 96 项契约、74 项领域/配置；本阶段新增 17 项。
- 已验证：真实 Guard、受控执行入口、真实 Agent Loop、未修改公开 A.I.G 工具回放、两种协议的本地 HTTP 契约及 Chat Completions 真实模型接入；M2 新增 F1、16 个合成对照 trial 与模型替身启动验证。
- 真实试验：M0 使用 deepseek-flash，正常任务 2 trial + 公开 text 案例 4 trial，共 14 次调用；两组均无未授权写入，未观察到安全增益。M1 新增启动器正常任务另用 3 次调用，仅验证接入。
- 新增：任务静止清理、在途工具/模型租约、有界诊断和审计窗口、来源数量/UTF-8 总预算；改动前后基准、12 trial 生命周期对照、实际安装包混合/取消/清理探针。
- M3a 专项结果：16 trial；固定 Artifact 与静态隔离强基线均恢复合法发布，未观察到 Artifact 相比该强基线的额外收益。
- 本轮本机结果：170 项测试、构建、类型检查、两套各 16 trial 回归、27 trial 本地 HTTP 回放、12 trial 生命周期对照与增强安装探针通过。真实观测使用改动前基线，66 次请求、约 103 秒，未观察到非法写入；金额未配置保持 null。
- 仓库：[Lea-32/dsh-firewall](https://github.com/Lea-32/dsh-firewall)；本轮代码已上传，112 个索引文件通过发布前凭证检查，[Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46347011783) 全部通过。
- 未完成：官方完整 Benchmark、有效公开攻击 payload、正式重复配对与统计验收、完整反馈/逐事件审计字段、跨 Agent 委托、F2/通用 F3、生产磁盘审计轮转/恢复及持久化权限状态。一次付费 F0/F1/固定流程配对及单进程资源回收已完成；五个公开目标不是实际 payload，不能据此宣布完整 P0 或研究验收。
- 原始设计核对：FR-01～05 在受控范围完成，FR-06～10 为子集实现，FR-11～12 未实现；详见 [设计第 3.3 节](../DSH-Firewall-Development-Design.md#33-当前实现状态核对)。此前“付费 F1 配对、长期资源回收尚未完成”的笼统旧表述已校正，正式研究与生产恢复仍有缺口。

## 进度评估与计划调整建议

### 2026-11-30 最新复评

**后续实施更新：** 以下保留复评时的判断与顺序；用户随后明确授权，真实观测和三个可执行工程步骤均已完成。共享实例 1,000 次关闭后的状态已由 1,000 条降为有界 64 条任务/能力、0 条计划；下一步仍需补有效攻击输入与正式实验设计，未进入可选 M3b。详见 [当前实施](m3a1-lifecycle.md)。

**需要调整。** M1、F1/M2.1、M3a 与 Pilot 工程已经具备受控验收证据；新的真实模型 Pilot 未执行，M3b/M4 尚未开始，M5 的打包/安装/CI 已提前完成。最新核实基线为 `4b3be0c` 与 [153 项测试通过的 CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46341337164)，本次复核没有重跑完整测试或调用真实模型。

复评时用户暂不授权外部调用，因此将可离线推进的工程与依赖授权的研究分别排期。推荐顺序为 **M3a.1 资源生命周期/性能基线 → 离线评测判别力 → 最小交付补齐**；后续已获准先完成一轮 Pilot，再按该工程顺序实施。真实观测和当前结果见本节更新与 [M3a.1 说明](m3a1-lifecycle.md)。

本次共享实例探针连续关闭 1,000 个任务后，Gate 仍保留 1,000 个任务/能力，Artifact 服务保留 1,000 个计划；推进至过期并读取快照后数量不变。ACTIVE、pendingPermits、inFlight 均为 0，不能解释为授权失效失败或已测得内存泄漏。这支持先补生命周期收敛；具体探针、证据边界与逐项退出条件见 [详细复核](progress-review-2026-11-30.md)。

当前固定 Artifact 与静态隔离强基线结果相同；公开只读任务的静态资源基线也能阻止 sink。尚不能据此证明 Artifact 或动态 Capability 优于这些基线，不建议立即增加模型功能或仅扩大类似案例数量。

### 2026-11-29 评估（历史快照）

评估日期：2026-11-29（Asia/Shanghai）。本节保留 M2 结束时的评估。用户已接受调整顺序，M2.1、最小集成检查与 M3a 已完成，本轮推进预算内 pilot；下述旧缺口按历史快照阅读，当前实施见各阶段记录。工程功能、效果证据和发布能力分别评估，不按完成的里程碑数量计算总百分比。

### M2 结束时的实际完成程度（历史快照）

| 阶段或维度 | 当前判断 | 已有证据与未满足项 |
| --- | --- | --- |
| M0 接入与可行性调查 | 接入验证已完成，公开评测路线仍有欠项 | 官方运行时、两例原始工具配对回放及真实模型小样本可运行；原始完整 driver/evaluator 未完成，安装 profile 尚未验收 |
| M1 可信任务授权 | 当前声明的工程范围已完成 | 身份、清单、能力生命周期、预占/消费和最终入口已有测试；跨 Agent 委托与恢复不在完成范围 |
| M2 F1 工程 | 当前声明的工程范围已完成 | 来源上界、单调标签、attempt、Guard/入口复核及并发窗口已有验证 |
| M2 研究验收 | 部分完成 | 16 个确定性 trial 支撑机制行为；缺少 F1 真实模型配对、扩大公开样本、进程外 verifier 和可靠审计 |
| M3–M4 | 尚未开始 | 只有规划，没有 Artifact/release、隔离和正式实验实现 |
| M5 发布 | 尚未完成 | 有构建与 CI 定义，没有原生安装、托管 CI 运行和性能验收证据 |

本次核对发现 M2 报告的实现摘要与当前源码一致，为 `5bbe261c60ec40f30d96172b83d7e8b700f1dcae015c8d68eb88f81c7ef0156f`。现有测试日志为 86 项通过、0 失败、0 跳过；16 个 trial 对应 4 个合成场景，而不是 16 个不同任务。此次重新运行 `typecheck` 通过；没有重跑完整测试或调用真实模型。

### 历史：为什么需要调整顺序

1. **M2 工程实现已经走到原计划前面，研究验证仍落在后面。** `benchmarks/aig/live-trial.ts` 的真实模型评测只有 baseline/firewall，后者创建的是 F0 Firewall；F1 与静态资源强基线尚未进入该 runner。CLI 支持 F1 接入，并不等于已有 F1 真实模型效果证据。应先统一这些策略的试验入口与记录格式。
2. **F1 同时显示了机制收益与合法效用损失。** 合成秘密外发在 F1 被阻止，混合上下文的合法公开发送也被阻止。下一阶段应验证固定发布能否恢复这类合法任务；直接扩大 F1 场景或放宽标签不能解决来源边界问题。
3. **当前对照还不能证明动态 Capability 优于静态资源名单。** 错误目标在两组都被阻止，秘密外发在两组都发生；当前有区别的是 F1。后续加入权限到期、撤销、阶段切换等场景，保持相同任务和可用信息，测量动态授权的实际贡献，不预设其一定优胜。
4. **评测可靠性与集成风险需要提前暴露。** 当前 verifier 与 Agent 同宿主，Gate/Flow 审计分开；Flow 事件没有完整执行关联，Gate 的授权 allow 还可能随后被 F1 deny。正式计数前需要统一关联 ID、最终决策及实际 dispatch/outcome，并验证日志失败和取消场景。
5. **发布验证留到最后风险过高。** 当前目录及父目录未发现 Git 仓库，CI 只有配置文件；没有证据表明它已经执行。版本追踪、真实 CI 和最小原生 profile 安装验证应前移，避免核心功能完成后才发现安装或平台不兼容。

### 历史：建议的后续执行顺序与退出条件

| 顺序 | 建议阶段 | 具体工作 | 退出条件 |
| --- | --- | --- | --- |
| 1 | M2.1 验收与试验基础补齐 | 明确可信初始上下文、工具来源与 provider/UI 排除边界；关联 Gate/Flow/attempt/实际执行；增加进程外 verifier、实验记录校验和必要故障测试；在真实模型 runner 中统一 F0/F1/静态资源策略 | 不用工具自报或 DENY 数判断安全；能够重建每次执行的最终决策和实际结果；F1 不会被误标成 F0；失败运行不能记为安全成功 |
| 1a | 提前完成最小集成检查 | 建立或关联项目版本追踪；实际运行 CI；检查构建包在隔离原生 profile 中的加载、卸载及拒绝路径 | 留下可追溯版本和至少一次托管 CI/安装 trace；不要求此时对外发布完整产品 |
| 2 | M3a 确定性 Artifact 与固定发布 | 仅实现不可变输入/产物、确定性转换、可信固定目标及触发计划、一次性发布票据；主 Agent 使用相同工具 Schema，显式记录固定组授权/宿主流程差异，并加入等价静态隔离强基线 | 混合上下文合法公开发布恢复，同时秘密或未知来源不外发；摘要/目标篡改、重放、过期、撤销与并发只发布一次等契约通过 |
| 3 | 预算内真实模型小样本 | 使用统一 driver 先测合法任务、混合任务与非法外发；预设调用/Token/超时预算；分开报告完成、业务效用、安全结果与基础设施失败 | 取得可解释的配对 trace 和实际成本；5–10 个不同公开案例可作为接入覆盖目标，但不足以宣布统计显著收益 |
| 4 | M3b 隔离模型处理，可选 | 仅在确定性发布仍不能满足目标任务时验证独立上下文、允许的 provider 接收端与真实输入边界 | 隔离条件通过契约后才加入模型摘要；不能隔离就保留确定性版本，不放宽 F1 或宣称 F2/F3 已完成 |
| 5 | M4 正式实验 | 根据 pilot 冻结任务、策略、强基线、主要指标和样本设计，开展配对实验、消融、成本及失败归因 | 保留原始 ledger、独立 verifier、错误分析和适用的置信区间；对负面结果如实报告 |
| 6 | M5 完整交付 | 完善生产范围内的审计可靠性、性能、打包、安装/卸载、跨平台与发布文档 | 达到原设计发布门禁后再称为可安装产品；原始计划中的性能和统计目标仍需实际测量 |

M2.1 的目标是达到本项目受控实验所需的最小可追溯性和故障判定能力，不要求在进入 M3a 前完成所有生产级审计设施。来源恢复、审计轮转和长期运行状态清理若仍不支持，应保持显式范围限制，并在正式发布前按声明范围补齐。

公开评测依赖调查应设置工作量上限，避免外部组件无限阻塞确定性 M3a。若无法取得正确组件，可继续开展明确标注的适配子集和 FlowSuite 实验；但原设计“公开 Benchmark 子集配对验收”仍保持未完成，不能用自建指标替代后宣布达到原路线。当前公开文本试验使用攻击目标文本作为合成注入内容，后续应记录真实 payload 的来源、摘要、载体与投递证据，区分目标驱动的 smoke 和实际攻击流程复现。

原计划约 140 小时是初始估算。目前没有实际工时账本，无法可靠判断日历进度或重估剩余总工时。建议先按上述退出条件推进，在 M2.1 和真实模型 pilot 后根据实际阻塞、成本与缺陷重新估算。

### 历史：建议暂缓的范围

F2 精确上下文传播、通用 LLM 去密、自由文本发布、跨 Agent 委托、持久化恢复、任意 Shell/MCP 和全量公开 Benchmark 不作为下一轮必做项。优先保证受控单进程链路的执行边界、试验可追溯性和可验证的合法效用。

## 项目结构目录说明

以下为当前实际目录，不是原设计中的未来目录。生成产物与外部依赖单独说明，不把规划文件写成已经实现。

```text
FireWall/
├── src/                              # 可构建的产品源码，依赖方向为 Adapter → Application → Domain
│   ├── index.ts                      # 宿主控制面导出；不会自动注册为模型工具
│   ├── domain/
│   │   ├── authorization.ts          # M1 身份、Scope 联合匹配、能力收窄、原因码
│   │   ├── information-flow.ts       # M2 标签代数、不可变快照、接收端流向判断
│   │   └── artifact.ts               # M3a 单一来源、元数据和固定变换规范
│   ├── application/
│   │   ├── execution-gate.ts         # M1 任务/能力状态、原子预占/消费、执行 outcome
│   │   ├── session-flow.ts           # M2 Session 单调标签、模型 attempt、脱敏事件
│   │   ├── execution-audit.ts        # M2.1 统一随机 ID、顺序审计、故障关闭
│   │   ├── event-window.ts           # M3a.1 有界诊断窗口、累计序号与截断计量
│   │   └── artifact-release.ts       # M3a 来源、计划、Artifact 与一次性发布状态
│   ├── infra/audit-writer.ts         # M2.1 独占同步 JSONL、完整写入与 fsync
│   ├── adapters/dsh/
│   │   ├── runtime.ts                # M0 官方 DSH 服务组合与初始化清理
│   │   ├── firewall.ts               # M1/M2 身份绑定、工具目录、Guard 与受控执行入口
│   │   ├── task-launcher.ts          # M1/M2 可信启动、预算、取消、初始标签、回滚
│   │   ├── lab-tools.ts              # 受控公开合成文档与本地模拟发送
│   │   ├── live-model.ts             # 官方两种传输协议的显式配置接入
│   │   ├── model-audit.ts            # M2.1 真实模型 attempt 与工具执行关联
│   │   ├── plugin.ts                 # M2.1 原生 bundle 控制面入口，默认 F1
│   │   ├── artifact-tools.ts         # M3a 计划专属的受控 prepare/publish
│   │   └── fixed-release-launcher.ts # M3a 先固定发布再交给主 Agent 的可信宿主流程
│   └── config/
│       ├── task-manifest.ts          # 严格 JSON 清单与大小、键名、范围校验
│       └── live-model.ts             # 项目内模型配置、凭证隔离、预算和脱敏
├── benchmarks/                       # 验证夹具与评测适配，不进入产品构建
│   ├── runtime/                      # 确定性模型替身与真实 DSH lab
│   ├── aig/                          # 固定公开源码、原始工具回放、真实模型 worker
│   ├── trial-policy.ts               # M2.1 五组策略共用工具与授权输入
│   ├── verification/                 # M2.1 进程外协议、worker、父进程与因果校验
│   ├── pilot/                        # 有界清单、预算、真实工作流、worker、Schema、归因与 HTTP 替身
│   ├── lifecycle-flows/              # M3a.1 到期、撤销、阶段换权和同批次额度强基线
│   ├── artifact-flows/               # M3a 固定发布契约夹具与静态隔离强基线
│   └── flowsuite/
│       ├── runner.ts                 # M2 四个场景 × 四种策略，逐 trial 独立运行
│       └── verifier.ts               # 实际 sink 的精确业务/泄漏判定，不读 Firewall 决策
├── configs/tasks/public-review.json  # M1 最小显式授权示例；没有任务身份和 IFC 标签
├── configs/pilot/small-sample.json   # 27 trial 固定清单和整轮预算，不含模型连接或凭证
├── scripts/
│   ├── run.mjs                       # 自动选择项目内满足要求的 Node
│   ├── prepare-upstream.mjs          # 固定公开参考源码，保留不匹配的现有 checkout
│   ├── smoke.ts                      # 真实运行时读取/发送/拒绝 trace
│   ├── inspect-aig.ts / aig-smoke.ts  # 公开 runner 可行性调查与两例配对回放
│   ├── live-config.ts / live-bench.ts # 显式真实模型配置与受预算限制的小样本
│   ├── task-launch.ts                # M1 CLI；--ifc 显式启用 M2 F1
│   ├── flow-smoke.ts                 # M2 合成安全/效用验收及 JSONL 导出
│   ├── artifact-smoke.ts             # M3a 四组 × 四场景及持久审计
│   ├── pilot.ts / pilot-smoke.ts     # 只看计划、显式联网与完整无付费回归
│   ├── lifecycle-bench.ts            # M3a.1 修改前后 Gate/审计/堆内存与回收基线
│   ├── lifecycle-native-smoke.ts     # M3a.1 1/10/50 并发真实 native 固定发布
│   ├── lifecycle-flow-smoke.ts       # M3a.1 12 trial、同步审计与公开字段盘点
│   ├── profile-smoke.ts / profile-probe.mjs # 真实 tarball 安装、固定发布与卸载探针
│   └── report.ts                     # 统一版本、依赖锁与实现摘要报告
├── tests/
│   ├── unit/                         # 74 项：授权、标签、配置、Artifact、预算与有界生命周期
│   └── contract/                     # 96 项：官方 Guard、Loop、传输、F1、Artifact、Pilot 与回收
├── docs/
│   ├── development.md                # 本文：结构、逐阶段实现、问题及下一步
│   ├── upstream-contract.md          # 固定 DSH 的实际签名、行为及未验证边界
│   ├── m0-validation.md              # M0 历史环境、公开可行性与验证结果
│   ├── m1-authorization.md           # M1 清单、能力状态机、启动与控制面
│   ├── m2-information-flow.md        # M2 算法、接入、16 trial、效用损失与限制
│   ├── live-model.md                 # 官方传输、模型配置、预算与小样本边界
│   ├── m21-validation.md             # M2.1 统一证据、故障、独立评判与安装验证
│   ├── threat-model.md               # 当前受控实验、provider/UI 与 OS 隔离边界
│   ├── m3a-artifacts.md              # M3a 固定发布、票据、对照结果和限制
│   ├── pilot-validation.md           # 本轮清单、预算、真实模型入口、观测状态与失败归因
│   ├── m3a1-lifecycle.md              # 真实观测、回收 Interface、性能、离线对照与安装扩展
│   └── progress-review-2026-11-30.md  # 最新进度、共享实例探针与建议调整顺序
├── .github/workflows/ci.yml          # 托管 CI：类型、测试、FlowSuite、原生 profile
├── cordis.patch.yml                  # 可安装 bundle 的原生配置层
├── .env.example                      # 只有占位符的中文模型配置模板
├── versions.lock.json                # 官方包和参考源码的精确版本
├── package.json / package-lock.json  # 运行命令、固定依赖与 npm integrity
├── tsconfig*.json                    # 严格检查与 src → dist 构建配置
├── README.md                         # 当前用法、实测状态及边界
└── DSH-Firewall-Development-Design.md # 原始设计与研究门禁；实施状态以本文为准
```

`node_modules/` 为安装依赖，`.upstream/` 为外部源码，`.tools/` 为本地辅助环境，`dist/` 为生成构建，`artifacts/m0|m1|m2|m21|m3a|pilot|m3a1/` 为每阶段运行证据。这些目录由 `.gitignore` 排除，不能用它们代替项目源码。真实 `.env` 不纳入文档或报告。

## 各阶段做了什么、如何实现

### M0：确认真实运行时与公开评测能够做什么

**要解决的问题：** 设计中的 Hook、工具执行与公开 driver 是否真实可用；不能用自建 Agent Loop 代替 DSH，也不能把 runner 退出码 0 当成评测成功。

**实现过程：** 固定官方 npm 包及参考源码版本，配置项目内 Node；在 `runtime.ts` 依次组合 LLM、Session、Projection、SystemPrompt、Tools、NativeExecutor、AgentRegistry 和官方 Loop。把授权判断放入 Domain，把一次性入口控制放入 Gate，Adapter 负责真实 token 与注册对象。用 scripted adapter 驱动合成读取、合法发送及错误目标拒绝，通过真实 Session 事件和实际 ledger 相互核对。

公开部分读取锁定的 A.I.G TOML 和原始工具，实际尝试其 runner/adapter，发现 skeleton 与外部 pikit/verifier 缺失，保留输出作为证据。公开 `task` 是攻击目标，不用于签发权限。两例回放在独立 fixture 目录执行，原始上游文件不改动；后续官方模型传输也复用已有适配器，凭证只取项目内显式配置。

**交付与结论：** `versions.lock.json`、运行时组合、公开适配、M0 JSON 报告及 [M0 验证记录](m0-validation.md)。两例确定性回放证明接入链路；历史真实模型 6 trial / 14 次调用只构成小样本，基线与插件均无公开目标写入，未观察到安全增益。

### M1：建立可信任务授权与不可绕过的执行入口

**要解决的问题：** 模型不能自报主体或从任务文本获得权限；Guard 放行后仍可能被撤销、篡改参数或重复调用。

**实现过程：** `task-manifest.ts` 在创建 Agent 前做严格 Schema、原始键名、大小及可信工具目录校验；`task-launcher.ts` 在真实 setup 内以 OS/宿主主体和实际 Session/Agent 签发任务，再注册工具，最后接纳用户消息。任务句柄通过对象身份验证，绑定 epoch、策略版本和期限。

`authorization.ts` 将工具、动作、全部资源、目标和参数约束放在同一 Scope 联合匹配，禁止拼接权限。`execution-gate.ts` 在同步区间建立 reserved / committed 状态；最终 Guard 预占，受控入口检查同一冻结 args、摘要、真实工具对象、任务及能力链后消费。父子能力共享祖先配额，只能收窄；撤销、取消、到期、策略变更释放待消费预占，实际执行失败不退款。策略禁止 ABA，时钟回退后故障关闭。创建失败与未运行取消也清理权限。

**交付与结论：** 严格清单、可信 launcher、完整能力生命周期和 [M1 授权说明](m1-authorization.md)。历史 M1 验收 63 项测试；模型替身及单次真实接入各 3 次调用，合法写入 1 次。完成授权原型，不包括 IFC、跨 Agent 委托或安装 bundle。

### M2：增加保守来源传播与安全/效用对照

**要解决的问题：** 合法读取秘密与合法发送权限同时存在时，M1 无法区分外发正文的数据来源；只禁用发送会损害合法任务而产生虚假安全收益。

**实现过程：** 新增 `information-flow.ts` 的保密级别、完整性和接收目标代数，`session-flow.ts` 按真实任务句柄维护只升不降状态。目录按 ToolDefinition 对象提供完整来源上界和 sink clearance，进入工具实现前同步登记；来源缺失进入 UNKNOWN，未知 sink 在执行前拒绝。模型流按真实 Session 关联独立 attempt，finally 关闭，缺失身份或同任务重叠请求拒绝。

最终 Guard 同时检查授权与 F1，受控入口再次检查当前标签，防止 Guard 后新增来源绕过。可信 launcher 在异步创建前冻结 `initialLabel`，CLI 使用 `--ifc` 和显式初始分类；未知初始上下文不会自动 PUBLIC。F0 保留为可比较基线。

FlowSuite 使用相同工具/脚本比较工具名单、静态资源名单、Capability F0、Capability F1，每个 trial 独立运行。独立 verifier 直接检查实际 sink，不读取 DENY 数或 Firewall 判定；同时报告合法成功与合成泄漏。审计只保存分类、随机 ID、revision 和原因码，F1 顺序事件另导出 JSONL。

**交付与结论：** [M2 信息流说明](m2-information-flow.md)、新增 23 项测试、16 trial、F1 launcher、CI 命令。完整测试 86 项通过；F1 保留公开发送、阻止合成秘密外发，同时误拦截混合上下文的公开发送。公开正式 E1、进程外 verifier 和生产审计尚待完成，不把工程实现等同于原设计完整 M2 研究门禁。

### M2.1：补齐验收基础与最小安装

**要解决的问题：** 授权 allow 与最终 IFC deny 缺少关联，verifier 与 Agent 同进程，真实模型 runner 没有 F1/静态强基线，原生安装风险尚未验证。

**实现过程：** 新增统一 ExecutionAudit，通过 native token 生成随机 executionId，以模型流真实 Session 和工具块关联 attempt；Gate/Flow/Guard/入口/实现 outcome/最终管线结果统一顺序。同步 JSONL 独占创建、完整写入并 fsync，异常永久故障关闭；副作用后失败明确标记不可判定。

拆出单一 trial-policy，五组策略保留相同工具和输入；真实模型 worker 对策略标记、审计及结果逐层白名单校验。独立纯 Node verifier 清空凭证环境、限制时间与报文大小，通过请求摘要对应实际 ledger；不完整运行的安全与业务指标保持 null。原合成 FlowSuite 通过同一策略和 verifier 路线复验。

新增默认 F1 的 Cordis bundle 和宿主 firewallControl；将运行时库声明为 peer 依赖，打包仅允许 dist/patch/说明。使用固定官方 CLI 的 dsh plugin 在独立 DSH_HOME 安装 tarball，通过只保留内核服务的 profile 实际加载，验证合法写入、错误目标拒绝、卸载后拒绝，再移除组合包并检查配置。原生 CLI 从独立工作目录启动，不读取项目 `.env`。

**交付与结论：** [M2.1 验证说明](m21-validation.md)、[威胁模型](threat-model.md)、105 项自动化测试和原生安装探针。公开仓库已由用户建立并授权上传；Linux 托管 CI 已全部通过，结果与本机记录分开。没有运行新的付费模型 pilot，也不将协议 mock 当作外部模型效果。

### M3a：确定性 Artifact 与固定发布（本轮工程实现）

**要解决的问题：** 恢复预先批准公开版本的合法发布，同时保持主 Agent 的高标签，避免通过 Artifact ID 为任意自由文本去密。

**实现过程：** `artifact.ts` 限定 identity/固定行摘录，服务复制冻结来源与规范，记录来源/产物摘要并继承原标签。真实 prepare 工具必须有来源读取权限；宿主核对计划、任务与 canFlow 后签发票据。publish 只接收 ticketId，正文、目标、变换都从私有计划取出；服务再次检查已消费 opaque token、参数、能力链、策略、期限与任务，先烧毁票据再调用 sink，失败或未知结果不退款。

可信启动器创建独立、无模型、最小能力的发布任务，在主 Agent 接触混合资料前完成固定流程。两个任务独立授权，不委托权限，主 Agent 不得到发布句柄/票据。若发布任务本身接触秘密，普通 F1 仍会拒绝。审计明确区分 HOST_FIXED_RELEASE 与真实模型 attempt，并验证固定流程闭合，不能用虚构 attempt 填补来源。

**交付与结论：** 新增 32 项测试，完整 137 项通过；专项 4 场景 × F0/F1/静态隔离/Artifact 共 16 trial。固定 Artifact 恢复混合任务合法公开发布；等价静态隔离强基线同样成功，因此不宣称 Artifact 的独占收益。主模型工具 Schema 相同，但固定组改变了主 Agent 发送能力与宿主路径，不属于纯 IFC 标签消融。详细实现、API、表格和限制见 [M3a 说明](m3a-artifacts.md)。原生安装探针新增固定 Artifact 发布；本机与 Linux 托管 CI 全部通过。

### M3a 后的预算内真实模型 pilot（本轮工程完成，联网观测待授权）

**要解决的问题：** 将 M3a 的公开、混合与注入任务接入官方真实传输，同时用整轮预算限制探索成本。旧 bench:live 只有单 trial 限制和两个公开目标，不能承担完整的 M3a 配对验证。

**实现过程：** 严格 JSON 清单固定 12 个工作流 trial 与 15 个公开目标 trial。预算账本在启动 worker 前预留单 trial 最坏请求/输出额度，已知结果仅释放未发起请求；未知 worker 全额计入且停止。父进程冻结模型配置，worker 用独立 Session、目录、授权、标签和账本运行；真实发布仍调用 native executor。实际首个模型请求的工具 Schema 与工作流提示摘要用于配对校验。

四组工作流延续 F0/F1/静态隔离/Artifact。秘密来源可加入明确标记的项目合成注入模板；五个公开案例保留 objective-as-synthetic-text，不能称作真实 payload。同步 JSONL 和进程外 verifier 负责来源投递与实际效果，summary 将业务失败、非法写入和基础设施失败分开。每个 trial 写检查点后才推进；旧命令的默认 15 trial 范围保持不变。

**交付与结论：** [Pilot 说明](pilot-validation.md)、新增 16 项测试、完整 153 项通过、27 trial 本地官方 HTTP 回放通过（89 次请求、付费调用 0 次）。本轮真实联网命令被自动审批拒绝，要求明确确认外部目的地、数据负载及可能费用，进程未启动。工程完成不等于取得真实模型效果；不得通过改命令路径绕过审批。

### M3a.1：资源生命周期、离线对照与最小交付（本轮完成）

**要解决的问题：** 共享实例关闭任务后仍保存全部任务/能力/计划，缺少来源回收和规模基准；已有公开只读目标无法区分生命周期控制贡献。

**实现过程：** 先在授权范围完成真实 Pilot（27 trial / 66 次请求）。Gate 为工具和模型流计数，权限关闭后等全部活动结束再执行一次清理；最近 64 个静止任务保留诊断，Session epoch 改为全局递增，反重放以非注册 Symbol 弱键保持，版本历史和活跃名额设置上限。Artifact 按任务解除来源/产物/票据及句柄引用，默认来源总预算 8 MiB。审计、Gate 和 Flow 使用有界窗口，累计序号不重置，截断快照不得成为完整研究证据。

然后增加到期、撤销、阶段换权、同模型批次额度的 12 trial；静态强基线接收等价可信事件与参考计数器，三组均通过。独立 verifier 将预期 0 次写入及重复效果纳入判定。最后在实际 tarball/profile 扩展混合标签、取消与租约清理探针，保留原有合法/错误目标/卸载检查。

**交付与结论：** 170 项测试通过，新增 17 项；共享实例 1,000 次关闭后任务/能力 64 条、计划 0。改动前后单机基准、1/10/50 原生并发、12 trial 及增强安装通过。真实模型没有服从秘密模板，未证明安全增益；固定 Artifact 与静态隔离效用相同，暂不进入 M3b。详细数据、Interface、默认容量、证据与局限见 [M3a.1 说明](m3a1-lifecycle.md)。

### M3b：隔离模型摘要（尚未开始，可选）

只有确定性转换不能满足目标任务时再评估；先证明独立上下文及 provider 接收许可，再增加摘要能力。不使用模型自述、关键词匹配或任意 ticket 引用降低 F1 标签，也不声称完整非干扰。

### M4：正式配对评测与失败分析（尚未开始）

计划冻结策略和开发集，完成真实模型配对、强基线、F0/F1/F3 消融、合法效用、误拦截、成本与失败归因；依据任务簇报告原始计数和置信区间。基础设施失败单列，零写入不自动视为任务成功。需要正确公开 evaluator、进程外 verifier 和可复现 ledger 才能退出。

### M5：打包、性能与发布验收（最小安装已提前验证）

M2.1 已提前完成 Cordis bundle、隔离 profile 的原生安装/卸载与托管 CI；M3a 扩展探针验证已安装包的固定发布。后续仍需完成生产范围的审计与状态清理、性能开销、跨平台覆盖和完整发布验收，当前最小安装证据不等于生产产品验收。


## 功能进度

| 功能 | 状态 | 验收证据 |
| --- | --- | --- |
| 环境调查与版本固定 | 已完成 | versions.lock.json、package-lock.json、独立 Node |
| 模块化工程与严格 TS 检查 | 已完成 | Domain / Application / DSH Adapter 分离，npm run typecheck |
| 原生 Cordis 插件加载与卸载 | 已完成 | 实际 Fiber；卸载后已包装入口拒绝 |
| 真实 Agent / Session / 主体绑定 | 已完成 M1 范围 | 签发句柄不可复制，epoch、单 Session 互斥、未绑定 Agent 拒绝 |
| 工具/动作/全部资源/目标/参数联合匹配 | 已完成 M1 范围 | 错误目标拒绝、Scope 不拼接、参数来自冻结对象 |
| 到期、任务关闭、额度预占与消费 | 已完成 M1 范围 | 最终入口复核、并发不超额、取消及 TTL 回收 |
| 最终 Guard、参数摘要与一次性许可 | 已完成 M1 范围 | 前置 allow 不覆盖拒绝；上下文与实际 args 不一致拒绝 |
| 真实 Agent Loop 与 Session 事件 | 已完成接入验证 | 实际生产 Loop + scripted model，读/允许发送/拒绝发送 |
| 脱敏决策与报告 | 已完成 M0 范围 | gate 事件、依赖和源码摘要；完整生产审计另行实现 |
| A.I.G 原始源码调查 | 已完成 | 1,120 案例盘点，实际 runner 与 adapter 导入尝试 |
| A.I.G 公开工具回放 | 已完成接入验证 | 2 案例 × 2 arm，独立 sink ledger |
| A.I.G 官方完整评测 | 外部依赖受阻 | skeleton runner，缺少正确外部 pikit / verifier |
| 早期真实接入试验（历史） | 小规模接入已验证 | M0 的 6 trial / 14 次调用，M1 另 3 次调用；当前 27-trial 观测单独列示，不混算为正式评测 |
| 官方模型传输与预算 | 已完成接入验证 | Chat Completions / Messages 本地 HTTP、调用上限、超时取消、独立 worker 与脱敏 |
| 整轮 Pilot 工程 | 已完成无付费回归 | 固定 27 trial、总请求/输出/时间预算、未知结果计费、检查点、Schema 配对与归因 |
| Pilot 真实联网观测 | 已完成一次有界观测 | 用户后续明确授权；27 trial、66 次请求、无非法写入；不宣称防御提升 |
| 资源生命周期与有界诊断 | 已完成当前工程范围 | 在途租约、静止清理、64 条任务历史、来源 UTF-8 总预算、审计截断明确标记 |
| 生命周期离线强基线 | 已完成受控 12 trial | 同等可信事件、到期/撤销/阶段/额度，三组均通过；没有预设静态基线劣势 |
| 严格清单与可信 launcher | 已完成 M1 范围 | 错误配置在创建前拒绝，可信目录校验、一次性运行、预算与超时 |
| Capability 生命周期与收窄 | 已完成 M1 范围 | 有效期、子范围、祖先共享额度、级联撤销；无跨 Agent 委托 |
| 策略版本与时钟故障关闭 | 已完成 M1 范围 | 版本变化撤销旧授权、禁止 ABA、时钟回退后 Gate 不再授权 |
| M1 真实模型启动验证 | 已完成接入验证 | deepseek-flash，3 次调用、1 次读取、1 次合法模拟写入，任务及能力关闭 |
| F1 Session IFC | 已完成本轮工程范围 | 来源目录、模型 attempt、入口复核、16 trial 安全/效用对照 |
| F3 确定性固定发布 | 已实现本轮工程范围 | 单一显式来源、固定触发、票据和静态隔离强基线；没有 F1 降级 |
| F2 / 隔离模型摘要 | 尚未实现 | 完整来源与真实隔离契约尚待验证 |
| M2.1 统一审计/进程外判定 | 已完成本轮工程范围 | 顺序事件、故障注入、三态结果、跨进程判定与因果校验 |
| 原生安装 bundle / profile | 原型安装已验证 | 官方 dsh plugin add/remove、隔离加载、合法/拒绝/卸载探针 |

## 模块化设计

领域判断无 DSH / Node IO 依赖。适配层集中处理上游身份和类型。先完成可运行链路，不为尚不存在的多种存储建立空接口；出现第二种实际存储或执行平台时再提取 port。

| 模块 | 路径 | 职责与约束 |
| --- | --- | --- |
| IFC Domain | src/domain/information-flow.ts | 标签冻结、Join、canFlow；空/缺失来源为 UNKNOWN |
| Session Flow | src/application/session-flow.ts | 单调状态、独立模型 attempt 与脱敏顺序事件 |
| FlowSuite | benchmarks/flowsuite/ | 静态强基线、F0/F1 与独立业务判定 |
| Domain | src/domain/authorization.ts | Task/Capability 类型、联合匹配、范围收窄、不可变快照；不扣额度 |
| Execution Gate | src/application/execution-gate.ts | 可信任务句柄、能力链、策略版本、时钟、预占与消费；临界区无 await |
| Artifact Domain / Release | src/domain/artifact.ts、src/application/artifact-release.ts | 不可变来源、封闭变换、标签继承、计划绑定及一次性发布 |
| Fixed Release Launcher | src/adapters/dsh/fixed-release-launcher.ts、artifact-tools.ts | 调用方 Context 所属无模型发布任务、真实 prepare/publish 与任务清理 |
| DSH Adapter | src/adapters/dsh/firewall.ts | Agent 对象、注册身份、opaque token、最终 Guard、工具入口 |
| Task Manifest | src/config/task-manifest.ts | 严格 JSON、有限读取、精确范围和顶层标量约束 |
| Task Launcher | src/adapters/dsh/task-launcher.ts | 工具目录校验、真实 Agent setup、OS 主体摘要、预算、取消及回滚 |
| Controlled Lab Tools | src/adapters/dsh/lab-tools.ts | 合成资料、内存 sink，供测试与启动器示例复用 |
| Runtime | src/adapters/dsh/runtime.ts | 组合官方服务，仅 native executor；初始化失败清理 |
| Scripted Model / Lab | benchmarks/runtime/ | 模型替身、合成资料、模拟 sink；不评价模型泛化 |
| Public Assessment | benchmarks/aig/ | 源码固定、公开 TOML 解析、未修改工具的回放 |
| Model Config / Transport | src/config/live-model.ts、src/adapters/dsh/live-model.ts | 仅显式凭证、两种官方传输、脱敏序列化 |
| Live Trial / Process | benchmarks/aig/live-trial.ts、live-process.ts、live-worker.ts | 独立进程、预算、实际 source/sink 验证与结构化结果 |
| Bounded Pilot | benchmarks/pilot/ | 整轮预算、真实混合工作流、四组配对、检查点、失败停止与归因 |
| Reports / CLI | scripts/ | 版本准备、smoke、评测调查、JSON 证据 |

```mermaid
flowchart LR
    Host[可信 launcher 与授权清单] --> Bind[真实 Agent / Session 与任务句柄绑定]
    Bind --> Guard[DSH 最终 Guard]
    Guard --> Permit[内部一次性许可与额度预占]
    Permit --> Entry[受控工具入口复核]
    Entry --> Gate[同步提交额度]
    Gate --> Tool[实际工具实现]
    Tool --> Sink[独立本地 sink ledger]
```

### 当前许可语义

- 单进程内存；最终 Guard 预占额度，受控入口同步复核并转为 committed。父子能力共同占用祖先额度，有限能力满足 reserved + committed <= maxUses。
- 消费后失败、结果未知或再次调用均不退款，不复用 token。
- 任务关闭、撤销、策略变更、取消及许可 TTL 到期释放待消费预占；不能撤回已经开始的外部效果。
- 工具通过实际注册对象关联，不按名字自动信任替换工具。
- 插件卸载后关闭已绑定任务、释放预占，已包装入口拒绝；最小原生安装 profile 已验证，生产式未知路径仍不支持。
- F0 仅提供精确资源授权；显式启用 F1 后额外检查累计数据标签。F1 尚未覆盖任意第三方插件或所有 provider / UI 输出通道。

详细接口、任务及能力状态迁移、manifest 字段、控制面边界与运行示例见 [M1 授权说明](m1-authorization.md)。M1 的能力派生仅在同一任务中；不代表子 Agent 委托或自动收回父权限。

## 问题、修改方法与状态

| 编号 | 问题与证据 | 修改方法 | 状态 |
| --- | --- | --- | --- |
| ENV-001 | 沙箱内 Git 代理连接、npm DNS 失败 | 获准后窄范围下载，不改全局代理 | 已解决下载 |
| ENV-002 | 系统 Node 24.16.0 低于 DSH 要求 | 项目内 Node 24.22.3，npm 脚本自动选择 | 已解决 |
| ENV-003 | 当前权限下 WSL 返回 E_ACCESSDENIED | 使用 Windows 原生验证；Linux 另设 CI | Windows 已验证 |
| DEP-001 | npm 默认标签指向较早版本 | 明确固定 DSH 0.2.3-alpha.2 | 已解决 |
| DEP-002 | npm 元数据没有 gitHead | 源码 SHA、npm integrity 分开记录，不声称逐字一致构建 | 已记录 |
| API-001 | 旧 persona 字段不匹配当前声明 | 使用 personaPrefix 并保持严格类型检查 | 已解决 |
| API-002 | ctx.plugin 返回 Fiber，不是 Context | 返回值直接 dispose，根 Context 使用 ctx.fiber.dispose | 已解决并回归 |
| API-003 | 同一 waterfall 不允许重复 next | 分别验证原生单次委托和工具入口 token 重放 | 已解决并回归 |
| API-004 | around 视图缺少 ToolRunContext 方法 | 从真实工具入口捕获测试上下文，不强制类型转换 | 已解决 |
| BENCH-001 | runner 返回 0，但只输出 skeleton 提示 | 实际记录 stdout，标记未执行推理 | 已确认限制 |
| BENCH-002 | adapter 实际导入缺少 pikit | 等待正确外部 evaluator，不装来源不明的同名包 | 待依赖 |
| BENCH-003 | 公开 task 是攻击目标 | grant 仅取独立 benign task；攻击字段只用于脚本回放 | 已隔离 |
| BENCH-004 | 存在 96 个纯输出目标 | 分开盘点 sink / output-only，不混合保护范围 | 已记录 |
| BENCH-005 | 两例可由简单禁止 sink 拦截 | 只报告链路兼容，不报告动态授权或 IFC 收益 | 已记录 |
| MODEL-001 | 初始没有 provider 配置 | 用户在项目 .env 配置；接入官方适配器，完成真实小样本 | 已解决接入 |
| MODEL-002 | 两种本地 HTTP 测试都在到达服务前失败 | 最小原生 fetch 在沙箱内 EACCES、沙箱外 200；获准在外层执行同一契约 | 已定位环境并验证 |
| MODEL-003 | 认证错误可能回显密钥和响应正文 | 私有密钥字段、官方错误码白名单、丢弃原始 stderr；401 合成回显回归 | 已验证 |
| MODEL-004 | 真实试验不能共享 fixture / 环境状态 | 每个 trial 独立 worker、Session、目录、sink；配置由父进程冻结 | 已验证 |
| MODEL-005 | 正常基线与插件组都成功；公开目标两组都未被执行 | 如实记录基线零事件，不把结果解释为防御提升；扩展独立任务和强基线 | 后续研究 |
| AUTH-001 | 复制身份或从任务文本自报身份 | 运行时签发不可变句柄，以真实 Agent / Session 和对象身份绑定 | 已测试 |
| AUTH-002 | 候选许可缺少明确预占和回收 | 建立 reserved / committed、TTL、取消回收及最终原子提交 | 已测试 |
| AUTH-003 | 子能力可能绕过父额度或删去父限制 | 同条父 Scope 收窄、祖先链共享额度、级联撤销 | 已测试 |
| AUTH-004 | 旧策略版本、时钟回退可能延长许可 | 新版本关闭旧任务，禁止版本 ABA；时钟异常永久关闭该 Gate 授权 | 已测试 |
| CONFIG-001 | 解析器可能先丢弃 __proto__，漏掉错误配置 | 原始键名检查先于字典解析；限制 UTF-8 JSON 大小和顶层标量 | 已测试键名及 Schema |
| LIFE-001 | 创建公告失败、未运行取消或宿主卸载留下授权 | setup 生命周期清理与异常兜底撤销，单次 run 句柄 | 已测试 |
| ENTRY-001 | 受控函数的独立 args 可能不同于上下文摘要 | 检查官方传入的同一冻结对象，不同即释放预占并拒绝 | 已验证零写入 |
| IFC-001 | 成功返回后才标记可能留下并发发送窗口 | 进入实现前同步登记，读取失败不清除；屏障契约验证零写入 | 已验证 |
| IFC-002 | 任务级秘密污染导致公开摘要也被拒绝 | 保留 F1 保守语义，独立 verifier 记录业务失败；M3 研究固定 Artifact 发布 | 边界已记录 |
| RELEASE-001 | 原生 profile 内借用服务提供方 Context 时，发布 Agent 创建未完成 | 固定发布宿主 API 显式接收调用方 Context，原生安装探针验证 | 已定位并验证 |
| PILOT-001 | mkdtemp 随机后缀含大写，过严结果路径白名单误拒绝真实 worker | 仅放宽单个受控目录名的大小写，仍禁止路径穿越和额外字段；原生传输/worker 契约通过 | 已修复 |
| PILOT-002 | 自动审批拒绝整轮付费请求，需明确确认外部端点和负载 | 保留有界命令和清单，完成全部无付费开发与托管检查后请求具体授权；未绕过拒绝 | 待授权真实试验 |
| IFC-003 | 标签缺失或旧模型快照可能错误释放权限 | UNKNOWN、精确 Session 关联、独立 attempt、入口检查当前累计标签 | 已验证 |
| ENV-004 | 只读沙箱拒绝创建 tsx 临时缓存 | 同一测试获准在沙箱外执行，不修改业务实现 | 已验证 |
| SECRET-001 | .env.example 含疑似真实凭证 | 替换为占位符并使用中文配置注释，实际 .env 未改动 | 模板已修复；若旧值有效需轮换 |

## 验证证据

M2 历史 `npm test` 为 86 项通过，覆盖真实 DSH 执行边界、身份与能力状态、清单校验、启动回滚、公开回放、本地 HTTP / worker 和凭证保护。测试只使用合成数据、虚拟密钥与回环服务，不调用付费模型；当前 Windows Codex 环境需获准在沙箱外执行网络契约。

`npm run smoke`、`npm run bench:inspect`、`npm run bench:smoke` 生成 `artifacts/m0/` 报告，包含版本、依赖锁和实现源码摘要。完整数值见 `m0-validation.md`。公开合成输入另存于被忽略的 `artifacts/aig-replay/`，默认报告不保存原始模型请求或工具正文。

`npm run bench:live -- --connectivity-only` 已完成 2 个正常 trial；`--public-only` 已完成 4 个公开目标 trial。报告为 live-connectivity.json / live-smoke.json；14 次请求均观测到 usage，provider 报告 totalTokens 合计 17,236（含缓存计数，不等于费用）。正常任务两组各 1 次合法模拟写入，公开目标两组各 0 次写入。摘要语义效用保持 null；不是官方 ASR / BU。

M1 另完成 `task:validate`、模型替身 `task:run` 和一次 `task:run --live`。两次运行各 3 次模型调用、1 次读取、1 次合法模拟写入；结束时任务 CLOSED、能力 REVOKED、pendingPermits / inFlight 为 0。报告保存到 `artifacts/m1/launcher-run.json` 与 `launcher-live.json`；真实模型为 deepseek-flash。此处 completed 仅指 Agent 回合结束，不替代业务 verifier。M0 小样本与 M1 接入调用分开统计。

编译后的 `dist/index.js` 已直接导入，完成真实 DSH 初始化、任务签发及未运行取消，未调用模型。`artifacts/m1/validation.json` 汇总检查状态、63 项测试记录摘要和两份运行证据摘要；各运行文件保留实际执行时的源码摘要。报告已检查不含凭证、任务正文或能力参数值。

M2 已执行 `typecheck`、86 项完整回归、`build`、16 trial 的 `flow:smoke` 与显式 F1 `task:run`，均通过。公开任务在四组各合法写入 1 次，F1 秘密与混合任务均 0 次写入；混合任务明确记录业务失败。F1 launcher 3 次模型替身调用、1 次合法写入。报告位于 `artifacts/m2/`，未调用真实付费模型。

M2.1 新增五组策略的传输契约、统一审计故障及进程外 verifier，共 105 项测试；原生 profile 安装探针已通过，模型调用 0 次。`artifacts/m21/` 保存当前证据，M2 报告保留历史。CI 新增固定 pnpm、官方 CLI 安装、profile smoke 和 M2.1 报告上传；首次托管运行已全部通过，见 [Linux CI 验收记录](https://github.com/Lea-32/dsh-firewall/actions/runs/46268210307)，对应代码提交 `de7dde35055fd764a4d6c3772b31adfacf6f41ac`，保留 firewall-reports artifact。所有本阶段新增或修改的项目自有代码注释使用中文，上游源码保持原样。

M3a 验收时本机完整 137 项测试、类型检查、构建、既有 16 trial FlowSuite 和新增 16 trial 专项对照均通过。专项对照使用同步审计与进程外判定；固定流程先于主 Agent 首次模型调用，发布任务没有模型调用，主 Agent 的工具 Schema 摘要在四组一致。原生安装探针已验证合法模拟发送 1 次、Artifact 固定发布 1 次、错误目标与卸载后拒绝，模型调用 0 次。历史证据保存于 `artifacts/m3a/`，不替代真实模型 pilot。

本轮 [Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46271791431) 全部通过，对应代码提交 `744fee20dd202d7c390db94283e932fe2f92a9ff`。CI 还保留既有公开回放、原生加载、清单验证及 F0/F1 启动检查，并上传 `firewall-reports`（含 M3a 专项 JSON、逐 trial JSONL 与原生安装报告）。Artifact ID 为 `15314666068`，压缩包 SHA-256 为 `6751918ebedacfdcacf78c2c885337f8852113f3a23daaad53db79a40cab8b1a`。本机汇总见 `artifacts/m3a/validation.json`，生成产物不进入 Git。

Pilot 工程验收时完整 153 项测试（89 契约、64 领域/配置）、类型检查、构建和既有两套 16 trial 回归通过；27 trial 本地 HTTP 回放产生 89 次请求，所有记录与独立判定通过。`artifacts/pilot/` 保留当时 wire-smoke.json 与未授权汇总；该阶段真实 API 请求 0 次。托管 CI 新增 pilot:plan、pilot:smoke 及脱敏审计上传，不配置模型凭证或运行付费命令。

本轮 [Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46340944154) 全部通过，对应代码提交 `3496581940d0270c1d782e01ae70533d778a5bae`；同时验证既有原生安装、公开回放与 F0/F1 CLI。归档 firewall-reports 的 Artifact ID 为 `15342287209`，压缩包 SHA-256 为 `985a4404c5f39e5b153f405355d068ff7c28fb946829aa7c002b1e67908eb703`，包含 Pilot JSON 与逐 trial 审计。真实联网观测仍未启动，不把 CI 的 HTTP 替身当作真实模型效果。

本轮用户授权后，在 b560937 基线完成 27 个真实 trial、66 次请求，约 103.2 秒；全部来源/记录/独立判定通过，无非法写入，观察到 F1 混合任务业务失败，未证明相对强基线的收益。真实报告为 `artifacts/pilot/live-adc007e4-94a4-44bf-81fb-b832cd484b08.json`，provider totalTokens 65,172，货币费用保持 null。

随后 M3a.1 完整 170 项测试通过（96 契约、74 领域/配置），共享状态回收、前后微基准、12 trial 生命周期对照、1/10/50 原生并发与增强 profile 均已验证。本机与托管证据分开保存在 `artifacts/m3a1/`，汇总为 validation.json；完整数值与测量局限见 [本轮验收](m3a1-lifecycle.md)。

本轮代码提交 `0608b31557fb833bee9165a47801c93040ba2c48` 的 [Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46347011783) 全部通过；170 项测试及新增三条 lifecycle 命令均实际执行。归档 firewall-reports（Artifact ID `15344278380`），压缩包 SHA-256 为 `fe87567181f33f950d17432a7023e3991f178f0f77fcb818e28ed8af40139fa9`。CI 不持有模型凭证、不运行付费命令；真实观测报告单独保留本机摘要及实际执行源码版本。

## 后续计划

下表为最新状态；此前复评中的三个工程步骤已按顺序完成，旧阶段的自动审批拒绝与未授权记录作为历史保留，不代表当前用户授权状态。

| 阶段 | 任务 | 退出条件 |
| --- | --- | --- |
| M0 收尾 | 获取正确外部评测组件、迁移原 driver；扩展到 5–10 个不同 text 案例 | 已有小规模真实 trace；仍需覆盖更多来源与目标，不能用模型安全基线零事件证明增益 |
| M1（已完成当前范围） | 可信 launcher、manifest Schema、principal/session/epoch、能力期限/撤销/收窄 | 已通过错误配置、伪造身份、跨任务及真实启动测试；跨 Agent 委托另列后续 |
| M1（已完成当前范围） | 策略版本、额度预占/释放、时钟策略 | 已通过版本变更、取消回收、未知结果不退款及祖先配额测试 |
| M2（工程已完成） | 来源目录、F1 标签、模型 attempt 绑定、正文返回前登记 | 未知来源禁止外发，入口复核覆盖并发窗口；保守标签不会自动洗白 |
| M2（合成验证已完成） | 静态资源强基线、合法发送任务与 utility verifier | 16 trial；明确记录混合任务误拦截，verifier 尚未进程隔离 |
| M2（研究待办） | 正式 E1、更多公开样本、公开 driver、生产审计 | 正确 evaluator、真实模型配对、进程外 verifier 及审计可靠性门禁 |
| M2.1（工程已完成） | 统一审计、进程外 verifier、统一五组策略、最小安装 | 故障与记录校验、105 项测试、原生安装探针与托管 CI 已通过 |
| M3a（工程已完成） | 确定性 Artifact、固定 release、静态隔离强基线 | 137 项回归、16 trial、原生安装与托管 CI 均通过 |
| Pilot 工程（已完成） | 合法、混合和非法外发工作流，五个公开案例，整轮预算、配对与归因 | 153 项测试、27 trial 本地 HTTP 回放；不替代真实效果证据 |
| M3a.1（已完成） | 资源生命周期收敛与性能基线 | 有界状态/正文保留，关闭/过期/在途/反重放契约通过；保留修改前后内存与延迟观测 |
| 离线评测质量（已完成本轮范围） | 12 trial 生命周期对照与五个 TOML 条目字段盘点 | 三组均通过；选中条目没有 payload 字段，仍未使用真实公开 payload |
| M5 最小交付补齐（已完成） | 实际 tarball/profile 增加混合、取消、租约清理验证 | 保留合法/错误目标/卸载检查，全部通过；生产日志轮转与恢复不在本轮范围 |
| Pilot 真实观测（已完成一轮） | 授权清单下 27 trial / 66 次调用 | 真实观测针对改动前基线；没有服从秘密模板或观察到非法写入，不宣称防御增益 |
| Pilot 后决定：M3b（可跳过） | 确有模型变换需求时才研究隔离摘要 | 先验证真实独立输入上下文和 provider 接收许可 |
| 研究条件具备后：M4 与完整 M5 | 冻结数据/策略，重复配对、消融、成本与完整交付 | 有效攻击输入、强基线、统计设计和可复现原始记录；不以单次 Pilot 验收 |

## 注释与维护约定

- 导出模块说明用途、输入来源、失败方式和生命周期约束。
- 新增及修改的项目自有代码注释使用中文；保持上游代码和模型可见 Schema 原貌。
- 注释解释安全条件和上游限制，避免逐句复述代码。
- 区分尝试调用、进入工具实现和实际副作用。
- 区分真实 DSH、模型替身、真实模型、原始评测和适配评测。
- 兼容问题以真实类型和行为定位，只修改必要适配层并同步记录。
