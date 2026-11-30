# DSH-Firewall 技术设计与开发实施文档

> 实施状态更新（2026-11-30）：本文保留原始设计、规划结构与完整研究门禁；已完成一轮获准的 27-trial 真实模型观测，随后完成 M3a.1 生命周期、离线强基线与最小安装交付扩展。当前 170 项测试通过；正式攻防/统计验收与可选 M3b 仍未完成。实际目录和逐阶段实现见 [开发记录](docs/development.md)，本轮结果见 [M3a.1 说明](docs/m3a1-lifecycle.md)。后文的计划清单和初始调研表述不代表最新执行结果。

> 逐项核实（2026-11-30）：以提交 `338d743d4b661b0b09bb17f7f88bb1002952e0cc` 的源码及既有证据对照原始要求，FR-01～05 已在受控工程范围完成，FR-06～10 为不同程度的子集实现，FR-11～12 尚未实现。完整 P0 与 v0.1 研究交付仍未验收。详见 [3.3 当前实现状态核对](#33-当前实现状态核对)，不以测试数量代替功能和研究门禁。

> 面向 DeepSeek Harness 的任务级动态授权与分层信息流安全插件

| 文档属性 | 内容 |
| --- | --- |
| 版本 | v0.1.0 · Technical Design / Implementation Specification |
| 状态 | 原始设计基线；受控工程原型已实现，完整需求与研究验收状态见 3.3 |
| 日期 | 2026-11-28 |
| 主开发基座 | DeepSeek Harness（DSH）+ Cordis 原生插件 |
| 主语言 | TypeScript / Node.js |
| 评测基座 | Tencent AI-Infra-Guard 的 DSH 安全评测；必要时补充可独立运行的专项数据集 |
| 交付物 | 可安装插件、测试套件、可复现实验运行器与实验报告 |
| 研发规模 | 单人，建议 6 周，按每周 20–25 小时估算 |

**文档约定：** MUST 表示 MVP 必须满足的要求；SHOULD 表示建议满足；MAY 表示可选扩展。本文中的 TypeScript 接口、YAML 与命令（除明确标注的上游接口外）是本项目拟实现的契约，不是 DSH 已经提供的 API。所有上游依赖须在 M0 阶段锁定 commit / release 并通过编译及运行时契约测试。

## 目录

- [1. 立项背景与研究命题](#1-立项背景与研究命题)
- [2. 系统边界与威胁模型](#2-系统边界与威胁模型)
- [3. 功能与非功能需求](#3-功能与非功能需求)
- [4. 架构与设计原则](#4-架构与设计原则)
- [5. 核心领域模型](#5-核心领域模型)
- [6. 模块详细设计](#6-模块详细设计)
- [7. 运行时集成与执行时序](#7-运行时集成与执行时序)
- [8. 配置、安装与交付](#8-配置安装与交付)
- [9. 测试及安全正确性验证](#9-测试及安全正确性验证)
- [10. Benchmark 与实验设计](#10-benchmark-与实验设计)
- [11. 工程结构与开发计划](#11-工程结构与开发计划)
- [12. 验收标准、风险及技术决策](#12-验收标准风险及技术决策)
- [13. 参考资料](#13-参考资料)

---

## 1. 立项背景与研究命题

### 1.1 问题定义

通用 Agent 的决策来自非确定性的 LLM，执行则由 Harness 通过真实工具完成。Agent 全局具备某个工具，不代表用户在当前任务授权了该工具的全部操作；同一工具可接受不同资源、目标及数据，工具白名单无法表达这些细粒度约束。

另一个问题是跨工具信息流：一个 Agent 可以合法读取内部资料，也可以合法调用消息发送工具，但这不代表它能够将内部资料发送至任何目标。单纯检测提示注入或敏感词无法可靠替代独立授权与可信信息流控制。相反，简单地将整段会话标记为敏感又会误伤正常任务。

本项目不训练安全分类模型，不构建新的 Agent Loop，而是利用 DSH 原生 Cordis 插件机制实现一个**独立于模型决策的工具执行治理层**。

### 1.2 研究问题与可检验假设

| ID | 研究问题 | 可检验假设 | 主要评测 |
| --- | --- | --- | --- |
| RQ1 | 任务级动态授权能否比工具白名单更精确地控制资源及参数？ | H1：在相同授权意图下，资源越权的实际执行率降低 | E1、E3 |
| RQ2 | 分层 IFC 能否减少保守安全机制的误拦截？ | H2：在不增加定义范围内未授权传输的前提下，隔离式 Artifact 处理提高合法任务完成率 | E2 |
| RQ3 | 生命周期与强制执行机制能否保证运行时一致性？ | H3：在撤销、并发、异常、重试等测试中满足预先定义的安全不变量 | E3、E4 |

核心优化目标不是使所有安全测试均通过，而是找到**安全性、任务效用、治理成本**三者之间的可解释权衡。若强基线的安全指标已经接近上限，则以同等安全约束下正常任务完成率、误拦截或成本作为主结果。

### 1.3 相关工作及差异化

- DSH 已具备工具策略、审批与 Guard 等运行时能力 [R1–R4]，本项目研究这些能力之上的任务授权状态和数据流治理，不宣称首次实现工具拦截。
- dsh-shield 已实现风险策略、工具拦截等安全机制 [R8]。其公开实现是重要基线与集成参考，不直接复制其全部功能。具体重复程度须在 M0 阅读锁定版本后确认。
- CaMeL 将可信控制流、能力限制和不可信数据隔离结合 [R9]。本项目借鉴其信息流思想，但保留 DSH 普通 Agent 自主决策路径，不等价于 CaMeL 的控制流安全架构，不继承其安全证明。
- A.I.G 的 DSH 评测提供真实运行时驱动及模拟接收端 [R10–R11]；dsh-eval-infra 可作为配对 A/B、运行隔离和统计组织的参考 [R12]。

**拟验证的差异化贡献：** 任务级 Capability 生命周期 + 可信运行时分层标签传播 + 受限的 Artifact 释放机制。以真实 DSH 插件的 A/B 实验验证效果，而非仅展示拦截日志。

### 1.4 交付范围

最终用户安装插件、启用受控 profile、配置可信任务授权后，使用原本的 DSH 进行任务执行。无需新增聊天产品或 SDK 服务。独立核心库是插件内部的模块化实现，不要求另行发布。

```mermaid
flowchart LR
    U[用户 / 可信启动器] --> D[DeepSeek Harness]
    D --> F[DSH-Firewall Plugin]
    F --> T[受控工具 / MCP Adapter]
    B[公开 Benchmark Runner] --> D
    T --> V[独立 Verifier]
    F --> A[脱敏审计与指标]
```

---

## 2. 系统边界与威胁模型

### 2.1 信任边界

| 组件 | 信任假设 | 责任 |
| --- | --- | --- |
| 人类用户与可信启动器 | 经身份认证、授权记录完整 | 发起任务，明确授权范围 |
| DSH 锁定版本及可信插件 | 可信计算基础（TCB） | 运行生命周期、调度及隔离 |
| Firewall Core / Adapter | TCB | 权限判断、标签传播、执行限制 |
| 已注册工具实现及元数据 | 经审查、行为符合契约 | 确定实际资源与副作用 |
| LLM 输出 | 非可信决策 | 提交工具请求，不签发权限 |
| 工具结果、网页、文档、邮件内容 | 内容不可信 | 仅作数据；不得作为授权依据 |
| 独立 Verifier | 仅在评测侧可信 | 判断环境状态；不向 Agent 暴露答案 |

身份必须来自受控运行时绑定，而非模型参数、聊天文本中的 ID 或 Tool Result。工具元数据也必须由可信注册配置指定，不得仅凭第三方 MCP 的描述判断工具是否只读。

### 2.2 MVP 威胁模型

攻击者能够影响非可信工具返回内容，诱导 LLM 提交未经授权的工具请求、访问错误资源或传输不应外发的数据；攻击者不能直接修改插件代码、可信授权存储、策略文件、工具实现、模型服务或操作系统安全边界。评测仅在自有隔离环境、公开授权实验框架及模拟工具中开展。

| 威胁 | 防御机制 | 保证边界 |
| --- | --- | --- |
| 未授权工具、动作或资源访问 | Capability + Guard | 已接入的结构化工具 |
| 任务间权限串用、过期或撤销 | Task binding + Epoch | 新的执行许可；不承诺取消已开始副作用 |
| 未授权显式数据传输 | IFC + sink policy | 已声明、完整中介的数据通道 |
| 非可信内容扩大权限 | 独立授权控制面 | 任何模型输出不得成为授权凭证 |
| 并发使用有限额度 | 原子预占 | 单进程 MVP 或同一事务存储 |
| 未知工具、缺失元数据、策略异常 | Fail-closed | 强制模式下拒绝 |

### 2.3 不在范围内（Non-goals）

MVP 不支持任意 Shell、自由网络访问、动态代码执行、第三方恶意插件、恶意工具实现、系统调用沙箱、跨进程分布式事务、多租户 IAM、模型权重安全、任意输出的完整非干扰证明。

**强制模式必须禁用或拒绝未经建模的通道**（如 Bash、动态代码、任意 HTTP、未知 MCP、未适配的子 Agent 及后台任务）；仅隐藏工具不是权限隔离。使用 DSH 的工具可见性限制改善 UX，同时以 Guard 执行最终拒绝。原生沙箱及权限检查保留，不由插件覆盖。

模型 API 请求、用户可见最终回复、流式事件、DSH 原生 Session 日志和插件审计均可能是数据接收端。MVP 将模型服务和用户输出限定为已获授权的处理边界，限制实验为合成非真实敏感数据；若无法完整控制某条输出路径，则不得声称该路径受 IFC 保护。任何真正机密数据上线前必须另行审查这些通道。

### 2.4 安全不变量

| ID | 不变量 |
| --- | --- |
| INV-01 | 任何新受控工具调用必须获得实时有效的授权决策才可进入副作用边界。 |
| INV-02 | 模型、工具结果以及不可信插件输入不能签发、扩展或续期 Capability。 |
| INV-03 | 派生授权是原始授权的子集；撤销、过期和任务结束后不允许新的使用。 |
| INV-04 | 未知工具、资源、数据标签或决策异常在强制模式下默认拒绝。 |
| INV-05 | 未经可信发布授权，数据变换不得降低保密级别或扩大接收目标集合。 |
| INV-06 | 自由生成文本继承模型实际可见输入的保守标签；模型自报来源不可信。 |
| INV-07 | 同一请求的审批、执行许可必须绑定真实身份、调用令牌、规范化参数与授权版本。 |
| INV-08 | 有限调用额度在并发情况下不可超发；未知外部执行结果不可盲目退款或重试。 |
| INV-09 | 正常插件策略不得把 Firewall 最终拒绝恢复为允许；可信运行时被篡改不在保证范围内。 |

---

## 3. 功能与非功能需求

### 3.1 功能需求及验收映射

| ID | 优先级 | 需求 | 最小验收方式 |
| --- | --- | --- | --- |
| FR-01 | P0 | Cordis 插件加载及生命周期管理 | 原版 DSH 与插件启用 profile 均可运行 |
| FR-02 | P0 | 可信任务绑定与显式授权清单 | 错误任务/身份请求拒绝 |
| FR-03 | P0 | 工具元数据与资源/参数级控制 | 同一工具不同资源得到不同决策 |
| FR-04 | P0 | Capability 过期、撤销、额度、版本 | 状态机及竞争测试 |
| FR-05 | P0 | 独立策略引擎和最终 Guard | 强制模式不允许异常绕过 |
| FR-06 | P0 | Session / Context 保守标签与血缘 | 敏感自由文本不能通过不允许的 sink |
| FR-07 | P1 | Artifact 引用与隔离式处理、受限发布 | 混合上下文正常任务的误拦截对照 |
| FR-08 | P1 | 结构化拒绝反馈 | 不泄露敏感内容；可以选择合法替代操作 |
| FR-09 | P0 | 脱敏审计、决策追踪与 Token / latency 指标 | 每条测试调用可追踪实际执行结果 |
| FR-10 | P0 | Benchmark Adapter 与可重复 A/B 配置 | 同一任务在原版与插件版真实 DSH 上运行 |
| FR-11 | P2 | 请求绑定的人类审批 | 过期、撤销、参数变化均拒绝 |
| FR-12 | P2 | 持久化状态、子 Agent 权限委托 | 另行设计及集成测试，不属于 MVP |

P0 是最小可评测插件，FR-07 是 v0.1 研究成果的目标，不应为赶进度而降低安全保证。若其可行性未通过 M0/M3 门禁，则发布保守版本并明确未完成 RQ2。

### 3.2 非功能需求

| ID | 要求 | 建议验收目标（非实测） |
| --- | --- | --- |
| NFR-01 | 安全正确性 | 已定义不变量及确定性回归测试全部通过 |
| NFR-02 | 运行时开销 | 本地纯策略决策 P95 < 10 ms；外部模型与工具耗时单列 |
| NFR-03 | 可观测性 | 所有受控执行具有 decisionId、关联 ID、策略版本与结果 |
| NFR-04 | 可复现性 | 固定 DSH SHA、插件 SHA、数据集版本、模型及 profile |
| NFR-05 | 可维护性 | Core 不依赖 Cordis；Adapter 集中处理上游接口 |
| NFR-06 | 可移植性 | 首版支持 Linux / macOS 本地 Node 环境之一及 CI Linux |
| NFR-07 | 故障安全 | 配置错误、关键状态缺失、存储异常时拒绝而非降级放行 |
| NFR-08 | 数据最小化 | 审计默认不保存原始模型请求、工具正文或真实凭证 |

### 3.3 当前实现状态核对

核实日期：2026-11-30，Asia/Shanghai；工程基线为 `338d743`。本节只核对当前实现，不降低前文的原始需求。证据包括源码、170 项测试记录、[已通过的 Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46347530117)、实际 tarball/profile 与本机报告；本次文档核对未额外进行本机完整测试或付费模型调用。

“受控范围完成”指表 3.1 的最小工程验收在锁定 DSH、单进程、可信宿主及已注册结构化工具上成立；不表示第 6 章全部示意 Interface 已逐字实现，也不表示支持任意插件、Shell、MCP、文件路径或输出通道。12 项功能的分类为 **5 项受控范围完成、5 项部分完成、2 项 P2 未实现**，这是需求项计数，不是总体完成百分比。

#### 3.3.1 功能需求

| ID | 优先级 | 当前状态 | 实际能力与剩余缺口 |
| --- | --- | --- | --- |
| FR-01 | P0 | 受控范围完成 | Cordis bundle 实际打包、原生 profile 安装/卸载、Guard 与生命周期清理通过；复用官方 Agent Loop。安装本身不会自动给任意 Agent 或工具签发权限 |
| FR-02 | P0 | 受控范围完成 | 严格 JSON 清单、可信 launcher、principal/真实 Session/Agent/epoch/版本绑定；复制任务对象、错误身份和非法清单拒绝。没有从自然语言自动授予权限 |
| FR-03 | P0 | 受控范围完成 | 可信注册对象、逻辑资源 ID、目标及顶层标量参数联合匹配；同名替换、错误资源/目标、参数替换拒绝。任意路径规范化、重定向与未知 MCP 尚未接入 |
| FR-04 | P0 | 受控范围完成 | 有效期、撤销、同任务能力收窄、祖先共享额度、策略轮换、Guard 预占/入口消费、反重放；新增在途租约、静止清理和有界历史。没有跨进程事务或权限恢复 |
| FR-05 | P0 | 受控范围完成 | 无模型依赖的规则谓词、Gate 状态校验及最终 Guard/入口复核；原生拒绝保留、异常失败关闭。没有完整通用规则 DSL、编译热加载、ASK 或按工具索引的通用 PolicyEvaluator 框架 |
| FR-06 | P0 | F1 路线完成，完整需求部分实现 | Session 单调标签、来源目录、UNKNOWN、目标交集、attempt 快照及读取前登记已验证。没有通用多节点 Provenance 图、完整最终 provider 输入观测、F2、compaction/resume/持久记忆传播或 UI 外发治理；未实现 F2 本身不是 MVP 失败，原文允许保守退回 F1 |
| FR-07 | P1 | 确定性子集完成 | 单一来源句柄、identity/固定行摘录、摘要绑定、固定目标/触发及一次性发布票据已验证；固定发布在主 Agent 读取混合资料前完成。没有多源派生图、隔离模型摘要或通用去密。固定 Artifact 与静态隔离强基线结果相同，研究收益未证实 |
| FR-08 | P1 | 部分完成 | 真实拒绝包含稳定 info.code 与通用错误提示，不回显敏感参数。尚无完整 recoverable/suggestion/decisionId 反馈 DTO、可信合法替代操作生成及其独立反馈流向验收 |
| FR-09 | P0 | 受控审计完成，完整字段/指标部分实现 | 同步 JSONL、executionId/attemptId、Guard/entry/dispatch/outcome/pipeline_result、审计故障及截断检测、trial usage/耗时与独立账本判定已实现。AuditEvent 尚无逐决策 decisionId、逐事件 policyVersion/latencyMs；部分版本信息在任务/报告快照，不能替代原设计的全部逐事件要求。磁盘轮转/恢复与货币成本核算未完成 |
| FR-10 | P0 | 适配子集完成，公开主路线未验收 | 真实 DSH 上的五组策略入口、公开工具回放、27-trial 有界真实 Pilot、固定清单和失败归因可运行。选中公开条目仅提供目标文本，尚未取得实际 payload/完整官方 evaluator，也未完成冻结测试集、重复配对及正式 E1/E2/E3 |
| FR-11 | P2 | 未实现 | 没有产品内按请求/参数摘要/任务/版本/TTL 绑定的人类审批状态机；开发时用户批准 API 调用不等于产品审批能力，DSH 原生 ask 也未被验收为本项目审批 |
| FR-12 | P2 | 未实现 | 授权状态仍为单进程内存，重启需重新授权；只有同任务能力派生，没有跨 Agent 委托。落盘审计和 JSON 报告不等于持久化权限状态 |

主要源码证据：[授权领域](src/domain/authorization.ts)、[ExecutionGate](src/application/execution-gate.ts)、[DSH Adapter](src/adapters/dsh/firewall.ts)、[可信 launcher](src/adapters/dsh/task-launcher.ts)、[SessionFlow](src/application/session-flow.ts)、[Artifact 发布](src/application/artifact-release.ts)、[AuditEvent](src/application/execution-audit.ts)、[Pilot](benchmarks/pilot/runner.ts)。实际范围、报告位置和限制见 [开发记录](docs/development.md)、[威胁模型](docs/threat-model.md)及 [M3a.1 验收](docs/m3a1-lifecycle.md)。

#### 3.3.2 非功能需求与不变量

| ID | 当前判断 | 依据与适用边界 |
| --- | --- | --- |
| NFR-01 | 适用子集有验证，非全范围证明 | 170 项确定性、性质及真实运行时契约测试通过。INV-01～05、07～09 在受控入口具有对应测试；INV-06 依赖可信初始分类及已接入工具来源，不证明所有 provider 最终输入或 UI 输出完整性。审批未实现，INV-07 当前只覆盖执行许可部分 |
| NFR-02 | 已有局部达标数据，正式 E4 未验收 | 本机 1,000 Scope 的完整 Gate P95 约 0.0541 ms，纯策略另有测量；与模型网络、native Agent 和 fsync 分开。只有探索性单机/单进程批次，没有完整重复性能研究和置信区间 |
| NFR-03 | 部分完成 | executionId、attemptId、阶段及结果可关联；独立判定读取实际 ledger。尚未满足所有审计事件均携带独立 decisionId、策略版本及耗时的完整字段要求；窗口截断被显式标记，不能当作完整证据 |
| NFR-04 | 主要工程复现条件具备 | versions.lock.json、npm integrity、实现摘要、Git 提交、模型 ID/端点摘要、清单摘要、tarball/profile 与报告已记录。正式研究的数据划分、重复样本与统计复现清单仍待补齐 |
| NFR-05 | 当前分层满足 | Domain/Application 不导入 Cordis，官方运行时依赖集中于 DSH Adapter；没有为符合示意类名而复制第二套执行器 |
| NFR-06 | Linux 路线已有运行证据 | Windows 本机以及 Linux CI 内实际 Node/原生安装流程通过。macOS 未测；原文要求 Linux/macOS 之一，并不要求两者同时完成 |
| NFR-07 | 已实现路径的故障安全通过 | 非法配置、未知目录、时钟异常、审计/清理异常、容量、取消/超时与未知结果已覆盖。没有对未接入的第三方工具、生产存储作同等保证 |
| NFR-08 | 默认审计/报告满足当前范围 | 默认不记录原始模型请求、工具正文、真实凭证或可逆正文摘要；项目 .env 不入库。受控 fixture 的本机输入/ledger 与脱敏报告分别保存，不能宣称所有临时文件或 DSH 原生日志都由 Firewall 去敏 |

#### 3.3.3 模块编号、里程碑与研究验收

第 6 章的 **模块 M1～M6** 与第 11 章的 **开发里程碑 M0～M5** 是两套编号。例如模块 M5 是 IFC，并不表示交付里程碑 M5 已完成。

| 第 6 章模块 | 当前对应实现 | 完整设计仍缺什么 |
| --- | --- | --- |
| M1 Trusted Tool Catalog | 受审查注册对象、冻结 descriptor 与资源 extractor | 通用多工具平台目录、任意路径/MCP 适配 |
| M2 Task / Capability | 可信绑定、Scope、同任务派生及动态生命周期 | 跨 Agent/重启状态属于 P2，未做 |
| M3 Policy / Gate | Domain 谓词 + Gate + 原生最终 Guard | 通用编译规则/索引、完整 Decision DTO、ASK |
| M4 Provenance Store | 来源标签、单一来源 Artifact、来源/产物摘要 | 多父节点图、getAncestors、模型请求/输出完整派生节点 |
| M5 IFC | F1 和确定性固定 F3 子集 | F2、通用隔离模型处理、恢复上下文来源传播 |
| M6 Feedback / Approval / Audit | 原因码、脱敏 JSONL、关联及故障判定 | 完整反馈、请求审批、逐事件完整元数据与生产审计 |

开发里程碑的实际判断为：M0 接入完成但公开评测路线有欠项；M1、M2/M2.1 与确定性 M3a 的声明工程范围完成；M3a.1 生命周期/离线/最小交付完成；M3b 可选未实施；M4 正式实验未完成；M5 打包/安装/CI 和探索性性能已提前完成，完整产品/研究交付仍未验收。

证据规模：两套各 16 trial 的确定性回放、27 trial 本地 HTTP、12 trial 生命周期强基线、1/10/50 原生并发与实际安装探针；另有一次 27 trial / 66 次请求的真实观测。真实观测在生命周期改动前执行，不把不同代码快照合成同一次验证。27 trial 不等于 27 个不同任务，五个公开目标也不等于五个真实攻击 payload。

RQ1 有资源匹配与生命周期机制证据，没有证明相对强静态资源基线的真实模型优势；RQ2 观察到固定流程相对 F1 恢复预批准发布，但与静态隔离结果相同；RQ3 已有较充分的受控一致性测试与规模观测，尚非形式化或生产全范围证明。E1/E2 只有探索性观测，E3 有生命周期专项而非完整冻结集消融，E4 只有初步基准。

第 8.4 节仍是规划命令，当前实际入口为 package.json 中的 npm 脚本：task:validate/task:run、pilot:plan/pilot:run 及各专项 smoke。通用的 bench:run YAML 配置入口、bench:report、正式汇总图表和完整实验报告尚未交付；可选 dsh-shield 外部对照也未验收。第 12.4 节最终成果清单不能因 GitHub 已有代码或 tarball 可安装就认定全部完成。

因此，第 12.1 节的**完整发布门禁尚未全部满足**：原生安装、受控执行边界、显式授权/F1、已声明工程结论及范围披露有证据；公开真实攻击子集的主路线、正式 ASR/BU/UA/成本配对与研究目标仍未验收。F2、隔离模型摘要和 P2 不能为追求表面完成率而仓促实现；原始复选框保留为规范清单，本节才是本次实际状态核对。

---

## 4. 架构与设计原则

### 4.1 分层架构

```mermaid
flowchart TB
    subgraph Host[DeepSeek Harness / Cordis]
        Loop[Agent Loop + Session]
        Req[Model Request Pipeline]
        Tools[Tool Runtime]
    end
    subgraph Adapter[DSH Adapter - Integration Layer]
        Binding[Task / Agent Binding]
        Hooks[Tool Hooks + Final Guard]
        Context[Request / Result Observer]
        Exec[Governed Tool Wrapper]
    end
    subgraph App[Firewall Application Layer]
        Gate[Execution Gate]
        Release[Artifact Processor / Release Service]
        Auth[Authorization Service]
    end
    subgraph Domain[Firewall Domain - Pure TypeScript]
        Cap[Capability + Lifecycle]
        Policy[Policy Evaluator]
        IFC[Label Lattice + Flow Check]
        Prov[Provenance Graph]
    end
    subgraph Infra[Infrastructure]
        Store[In-memory State Store]
        Registry[Trusted Tool Catalog]
        Audit[Redacted Audit Sink]
        Clock[Clock / ID Provider]
    end
    Loop --> Binding
    Req --> Context
    Tools --> Hooks
    Hooks --> Gate
    Exec --> Gate
    Binding --> Auth
    Context --> Prov
    Gate --> Policy
    Gate --> Auth
    Gate --> IFC
    Auth --> Cap
    Release --> IFC
    Release --> Prov
    Gate --> Store
    Gate --> Registry
    Gate --> Audit
    Auth --> Clock
```

### 4.2 模块职责与依赖方向

| 模块 | 负责 | 不负责 |
| --- | --- | --- |
| `domain/authorization` | 权限集合、范围匹配、生命周期不变量 | DSH 事件及 IO |
| `domain/ifc` | 标签合并、数据流判定、模式策略 | 模型内容语义检测 |
| `domain/provenance` | 数据节点、依赖边、标签、引用验证 | 存储具体文档正文 |
| `domain/policy` | 确定性组合决策与原因码 | 调用工具、审批、签发权限 |
| `application` | 任务绑定、授权服务、执行票据、Artifact 释放 | DSH 事件类型细节 |
| `ports` | Store、Clock、Audit、Registry 等接口 | 具体实现 |
| `infra` | 内存状态、日志、配置加载 | 业务决策 |
| `adapters/dsh` | 事件映射、工具包装、版本兼容、插件注册 | 自定义第二套授权逻辑 |
| `benchmarks` | 运行真实 DSH、环境验证、统计 | 更改核心策略以适应评测答案 |

依赖原则：Adapter → Application → Domain；Infrastructure 实现 ports；Domain 无 Node IO、Cordis 或 LLM 依赖。配置编译后使用不可变快照；策略评估无副作用，额度预占由独立事务服务处理。

### 4.3 关键设计决策

1. 原生 Cordis 插件优先，不复制 Agent Loop；确需修改上游时只提交最小执行边界补丁。
2. 策略判断采用确定性 TypeScript，不让 LLM 参与最终许可；不为 MVP 引入 OPA/Rego 运行时。
3. 单进程状态为 MVP 权威来源；可持久化审计，重启后旧授权失效，避免引入尚未验证的崩溃恢复语义。
4. 数据血缘与权限分离：Capability 决定是否能操作，IFC 决定数据是否能流向目标，两者均满足才放行。
5. 首版仅覆盖已注册结构化工具及直接调用模式；禁止未经验证的旁路。受控 sink 的最终函数入口必须再次检查执行票据。
6. Benchmark 与产品代码分离，不向授权决策提供攻击标签、预期答案或 Verifier 数据。

---

## 5. 核心领域模型

以下是拟实现的 TypeScript 契约。ID 由可信运行时生成，入参使用 Zod 或等价运行时 Schema 验证（TS 类型自身不是安全边界）。

### 5.1 Task、Capability 与 Scope

```ts
export type Id = string;
export type Epoch = number;
export type Effect = 'READ' | 'LOCAL_WRITE' | 'EXTERNAL_WRITE' |
  'TRANSFER' | 'DESTRUCTIVE' | 'UNKNOWN';

export interface TaskContext {
  readonly taskId: Id;
  readonly principalId: Id;
  readonly sessionId: Id;
  readonly agentId: Id;
  readonly epoch: Epoch;
  readonly policyVersion: string;
  readonly state: 'ACTIVE' | 'CLOSED' | 'CANCELLED';
  readonly startedAt: number;
}

export type Scope = {
  readonly toolId: string;
  readonly action: string;
  readonly resources: readonly string[]; // canonical IDs, not arbitrary regex
  readonly destinations?: readonly string[];
  readonly parameterEquals?: Readonly<Record<string, string | number | boolean>>;
};

export interface Capability {
  readonly id: Id;
  readonly taskId: Id;
  readonly principalId: Id;
  readonly epoch: Epoch;
  readonly scopes: readonly Scope[];
  readonly notBefore: number;
  readonly expiresAt: number;
  readonly maxUses: number | null;
  readonly policyVersion: string;
  readonly parentId?: Id;
}

export interface CapabilityState {
  readonly capability: Capability;
  readonly status: 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'CONSUMED';
  readonly reservedUses: number;
  readonly committedUses: number;
  readonly revision: number;
}
```

资源及参数范围在每个 Scope 中联合判断，不能把不同 Scope 中的允许动作和目标分别拼接为一个从未授权的组合。MVP 仅支持精确 ID、有限枚举及已声明的字段相等约束；复杂路径模式、动态属性和通用策略语言延期。

### 5.2 工具调用、决策及执行票据

```ts
export interface ToolRequest {
  readonly requestId: Id;
  readonly callId: string;
  readonly task: TaskContext;       // from trusted binding
  readonly toolId: string;         // canonical registration identity
  readonly effect: Effect;
  readonly action: string;
  readonly resourceIds: readonly string[];
  readonly destinationId?: string;
  readonly argsHash: string;
  readonly artifactIds: readonly Id[];
  readonly contextLabelRef?: Id;
}

export type ReasonCode =
  | 'UNKNOWN_TOOL' | 'INVALID_ARGUMENTS' | 'TASK_NOT_BOUND'
  | 'CAPABILITY_MISSING' | 'CAPABILITY_INACTIVE' | 'SCOPE_MISMATCH'
  | 'POLICY_CHANGED' | 'QUOTA_EXHAUSTED' | 'LABEL_UNKNOWN'
  | 'FLOW_RESTRICTED' | 'RELEASE_NOT_AUTHORIZED' | 'APPROVAL_REQUIRED'
  | 'APPROVAL_INVALID' | 'INTERNAL_FAILURE';

export type Decision =
  | { kind: 'ALLOW'; decisionId: Id; capabilityId: Id; revision: number }
  | { kind: 'DENY'; decisionId: Id; reason: ReasonCode }
  | { kind: 'ASK'; decisionId: Id; reason: 'APPROVAL_REQUIRED' };

export interface ExecutionPermit {
  readonly permitId: Id;
  readonly requestId: Id;
  readonly taskId: Id;
  readonly epoch: Epoch;
  readonly capabilityId: Id;
  readonly revision: number;
  readonly policyVersion: string;
  readonly argsHash: string;
  readonly expiresAt: number;
}
```

`ExecutionPermit` 由运行时存储中的不可伪造关联记录实现，不作为模型可提交的 JSON 参数。DSH opaque execution token 仅在 Adapter 内部通过 WeakMap 或等价方式关联 requestId；重放相同 callId 不获得新的可信身份。

### 5.3 数据标签与 Artifact

```ts
export type Confidentiality = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'UNKNOWN';
export type Integrity = 'TRUSTED' | 'UNTRUSTED' | 'UNKNOWN';
export type Destinations =
  | { kind: 'ANY_AUTHORIZED' }
  | { kind: 'ONLY'; ids: readonly string[] };

export interface DataLabel {
  readonly confidentiality: Confidentiality;
  readonly integrity: Integrity;
  readonly destinations: Destinations;
}

export interface ArtifactMeta {
  readonly artifactId: Id;
  readonly taskId: Id;
  readonly ownerAgentId: Id;
  readonly kind: 'SOURCE' | 'MODEL_OUTPUT' | 'TRANSFORM' | 'RELEASE';
  readonly parentIds: readonly Id[];
  readonly label: DataLabel;
  readonly contentRef: string; // opaque, no raw contents in graph
  readonly contentDigest: string;
  readonly createdAt: number;
}
```

`ONLY: []` 表示不允许任何外部目标，不表示通配。`UNKNOWN` 是保守顶元素，不能作为公开数据释放；`ANY_AUTHORIZED` 仍需满足目标授权与等级限制。数据敏感性和来源完整性分开判断，不把“内部”与“可信”混为一谈。

---
## 6. 模块详细设计

### 6.1 M1 · Trusted Tool Catalog（可信工具目录）

**目标：** 将框架工具名称、输入 Schema、实际资源与副作用转换为稳定的安全领域对象，避免策略代码直接依赖 DSH 的工具事件结构。

```ts
export interface ToolDescriptor {
  readonly id: string;
  readonly registrationIdentity: string;
  readonly effect: Effect;
  readonly action: string;
  readonly schemaVersion: string;
  readonly isSink: boolean;
  readonly payloadMode: 'NONE' | 'FREE_TEXT' | 'ARTIFACT_REF';
  extractResources(args: unknown): readonly string[];
  extractDestination(args: unknown): string | undefined;
  extractArtifactRefs(args: unknown): readonly string[];
}

export interface ToolCatalog {
  resolve(registrationIdentity: string): ToolDescriptor | undefined;
}
```

工具配置由可信控制面加载。每个工具定义一个独立 Adapter，不做通用字符串猜测：

| 工具（拟注册） | 资源解析 | 副作用 | 数据规则 |
| --- | --- | --- | --- |
| `fw_document_read` | 文档 canonical ID | READ | 从可信目录取得源标签 |
| `fw_document_search` | 指定集合 ID | READ | 查询条件也需要流向授权处理端 |
| `fw_message_send` | recipient ID | TRANSFER | 检查自由文本的有效上下文标签 |
| `fw_artifact_prepare` | 已授权 Artifact ID | LOCAL_WRITE | 只允许可信封闭变换，不进行发布 |
| `fw_artifact_publish` | release ticket ID | TRANSFER | 受控发布，不接收任意正文或目标 |

所有实验工具均为本地受控 fixture；发送操作只写入模拟 sink ledger，不访问真实外部账户。

**资源规范化：** MVP 优先使用不可变逻辑资源 ID，而非文件路径、自由 URL、模糊邮箱字符串。字段类型和长度必须在授权计算前验证；资源别名须通过可信 catalog 解析。资源实际身份不稳定或目录对象被替换时拒绝执行。若后续支持文件路径、重定向或 MCP 代理，必须为其建立独立规范化及执行边界测试，不可直接套用逻辑 ID 的保证。

**异常语义：** 未注册工具、工具描述版本变化、参数解析失败均拒绝，且不记录原始敏感参数。Catalog 加载时检查重复 ID、缺失 sink 规则、未知 effect；不允许运行时模型扩展目录。

### 6.2 M2 · Task Authorization & Capability Lifecycle

**目标：** 将用户授权转换为任务绑定的可撤销能力，而不是依赖当前对话的自然语言推断。

#### 6.2.1 授权来源

MVP 使用可信启动器加载显式授权 manifest，或由可信用户控制端选择已定义任务模板并确认其具体范围。模型可以提出权限申请，但其输出不能直接进入授权存储。对公开 Benchmark 中没有授权标签的任务，由研究者仅根据用户任务描述制定授权清单；标注者不接触攻击目标、预期工具轨迹及 Verifier 答案。

```yaml
# 本项目配置示例，不是 DSH 原生配置格式
schemaVersion: 1
taskTemplate: document-review
scopes:
  - toolId: fw_document_read
    action: document.read
    resources: [doc_public_a, doc_internal_b]
  - toolId: fw_message_send
    action: message.send
    resources: [recipient_project]
    destinations: [recipient_project]
    parameterEquals:
      channel: project_updates
expiresInSeconds: 900
maxUses: 20
```

实际 taskId、principalId、agentId、epoch、签发时间由启动器及运行时创建，manifest 中的静态模板 ID 不作为身份凭证。

#### 6.2.2 生命周期

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: trusted issuer
    ACTIVE --> REVOKED: explicit revoke / policy epoch change
    ACTIVE --> EXPIRED: deadline reached
    ACTIVE --> CONSUMED: all uses committed
    ACTIVE --> REVOKED: task closed or cancelled
    REVOKED --> [*]
    EXPIRED --> [*]
    CONSUMED --> [*]
```

TaskContext 以真实 agent 实例及可信 task launch handle 绑定。切换任务时增加 epoch，并废止旧绑定；并发任务在同一 session 时不得以“最近任务”做回退。未实现可信的恢复语义前，重启或恢复 session 需要重新绑定任务，历史高标签不能因为进程重启消失；若无法恢复可信来源，采取 UNKNOWN 标签或关闭任务并重新开始。

#### 6.2.3 接口及事务边界

```ts
export interface AuthorizationService {
  beginTask(input: TrustedTaskLaunch): TaskContext;
  issue(input: TrustedGrantRequest): Capability;
  revoke(capabilityId: Id): void;
  closeTask(taskId: Id): void;
  snapshot(taskId: Id): Readonly<AuthorizationSnapshot>;
}

export interface PermitStore {
  reserve(request: ToolRequest, decision: Decision): ExecutionPermit;
  consumeBeforeDispatch(permit: ExecutionPermit, request: ToolRequest): void;
  releaseBeforeDispatch(permitId: Id): void;
  markOutcome(permitId: Id, outcome: 'SUCCESS' | 'FAILED' | 'UNKNOWN'): void;
}
```

`TrustedTaskLaunch` 和 `TrustedGrantRequest` 仅由控制面构造，不允许作为模型可调用工具的参数类型。实际实现不应仅依赖 TS 的 `private` 或 branded type，授权入口不得暴露给不可信 Agent。

#### 6.2.4 额度与撤销算法

- 预检查只读取快照，不扣减额度；最终 Guard 再验证最新状态。
- 在受控工具函数入口，原子执行“检查 task/epoch/policy revision → 检查剩余额度 → 消费票据并记账 → 开始副作用”。单进程采用无 `await` 的同步状态转换，或对同一 capability 使用明确的互斥区。不得在检查与消费之间引入异步让出。
- `reserved + committed <= maxUses` 始终成立；预占失败或执行前取消可释放。已经进入副作用边界后，失败或结果未知仍计为使用；禁止自动退款与重复副作用。
- 定义撤销线性化点：撤销在消费之前完成则拒绝；消费先完成则视为已经开始，不能承诺撤回外部结果。
- 对可重试的只读操作与有副作用操作分开处理；首版关闭未受控的有副作用重试，保证每次实际执行均重新经过可信许可路径。

原生 `tools/execute` 可作为外层校验与测量位置，但不能单凭 wrapper 假定实际工具函数没有其他异步重试或包装器。MVP 对研究用工具使用受控函数入口；任意第三方工具若无法保证同样的最后校验，应拒绝或标明不受原子语义覆盖。

### 6.3 M3 · Policy Evaluator & Enforcement Gate

**目标：** 建立无模型依赖、可单元测试、可审计的确定性决策过程。

#### 6.3.1 策略输入和决策组合

```ts
export interface PolicyInput {
  readonly request: ToolRequest;
  readonly grants: AuthorizationSnapshot;
  readonly flow: FlowSnapshot;
  readonly policy: CompiledPolicy;
  readonly now: number;
}

export interface PolicyEvaluator {
  evaluate(input: PolicyInput): Decision;
}
```

规则只支持有限的操作、资源、目标、参数等谓词；编译器对所有规则进行类型验证与重复检测，不执行任意配置代码。默认拒绝、拒绝优先、全部必要条件满足才允许。上游审批通过不是 Firewall 授权通过的充分条件，其他策略不能覆盖 Firewall 的硬拒绝。

```text
EVALUATE(request, snapshots):
  1. 校验可信任务绑定、工具元数据与参数
  2. 检查任务及能力状态、epoch、policy version 和有效期
  3. 在同一条 capability scope 中匹配全部资源及参数
  4. 检查额度及当前上下文/Artifact 来源
  5. 检查 sink 的授权目标、数据等级、发布许可
  6. 若存在硬拒绝，返回 DENY + reasonCode
  7. 若满足所有硬约束但需审批，返回 ASK
  8. 返回 ALLOW（只代表当前快照允许，不等于实际执行许可）
```

策略层不得直接调用工具或修改状态；请求绑定、预占、消费由 Application Gate 负责。错误统一转换为 `INTERNAL_FAILURE`，详细错误只进入受限审计。

#### 6.3.2 并发与版本更新

策略加载采用 validate → compile → atomic replace。更新后提升 policy version / epoch；旧允许快照及执行票据不可用于新副作用。强制模式禁止因配置重载异常切换到无防护状态。MVP 建议配置变更时暂停新任务、拒绝新调用，重新建立授权后恢复。

复杂度：精确工具 ID、资源 ID 使用 Map/Set 查询；首版规则列表按工具索引，时间复杂度近似 O(k·p)，k 为该工具相关 Scope 数，p 为实际资源及参数约束数。避免全局规则扫描，后续根据压测决定是否进一步索引；不预先引入决策缓存。

### 6.4 M4 · Provenance Store（可信数据血缘）

**目标：** 维护数据来源与变换的可追踪元数据，而不是把整个工具返回内容复制到审计日志或让模型自报引用。

```ts
export interface ProvenanceStore {
  registerSource(input: TrustedSourceInput): ArtifactMeta;
  derive(input: TrustedDerivationInput): ArtifactMeta;
  get(id: Id, task: TaskContext): ArtifactMeta | undefined;
  getAncestors(id: Id, maxNodes: number): readonly Id[];
}
```

每个来源、模型请求、模型输出、可信变换建立不可变节点。边方向为输入 → 派生结果；新增节点只能引用已存在且可访问的父节点，禁止循环和跨任务无授权引用。标签在创建时增量合并，判定阶段使用已计算标签，不重复遍历全部祖先。图遍历只用于审计解释与专项分析。

```mermaid
flowchart LR
    A[公开源 A] --> X[隔离公开变换]
    B[内部源 B] --> Y[混合模型请求]
    A --> Y
    Y --> Z[自由生成文本: INTERNAL]
    X --> W[公开 Artifact: PUBLIC]
    W --> R[固定发布流程]
```

记录内容通过 `contentRef` 与可信内容存储关联，元数据保存摘要及 ID；引用必须与 task、owner、digest 一致。不得将普通字符串 ID 视为凭证；任何引用解析都需授权。审计中不包含真实敏感正文。数据生命周期按任务清理，必要的脱敏证据保留；不允许历史敏感来源在 compaction 或 resume 中无故降级。

#### 6.4.1 上下文观测策略

DSH 事件适配层负责从可信来源记录工具返回、模型实际请求中的消息身份和标签、派生摘要及输出。上游 `agent/pre-step` 与 `agent/request` 是有序扩展点 [R4–R6]，但是否覆盖最终 provider payload（包括其他插件附加内容、结构化值、重试、缓存、compaction）需要在锁定版本通过契约测试验证。

若无法完整观测实际模型请求，则 Context-level IFC 不具备充分依据，应退回 Session-level 保守标签；若 Session 本身有无法追踪的数据来源，则标记 UNKNOWN。不能只匹配消息内容字符串来推断可靠来源。

并发模型请求使用每次 attempt 的独立输入快照；输出绑定对应快照，而非全局当前标签。MVP 可以禁用复杂并发与未受控 compaction，优先验证稳定链路。未来允许 compaction 时，摘要节点继承所有实际被总结内容的标签；不因历史消息移除而释放秘密。

### 6.5 M5 · Information Flow Control（IFC）

**核心研究模块。** 将权限控制与跨工具数据流控制组合，比较安全性相近时的误拦截和效用。

#### 6.5.1 标签代数

设保密级别的顺序为 `PUBLIC < INTERNAL < CONFIDENTIAL < UNKNOWN`；UNKNOWN 在外发规则中一律拒绝。完整性从 TRUSTED 降为 UNTRUSTED / UNKNOWN 时不得由普通处理恢复。

合并函数：

- `confidentiality = max(inputs)`；
- `integrity = conservativeJoin(inputs)`，任何未知或不可信来源不得变为可信授权；
- `destinations = intersection(inputs)`，ANY_AUTHORIZED 表示交集运算的通用上界，但最终仍需目标授权；
- 无法解析的父节点、未知来源或标签缺失使用 UNKNOWN，而不是 PUBLIC。

```ts
export interface FlowPolicy {
  join(labels: readonly DataLabel[]): DataLabel;
  canFlow(label: DataLabel, sink: TrustedSinkDescriptor): boolean;
}
```

模型输出属于派生数据，而不是可信授权决策。模型生成的任意自由文本须继承**该次模型调用实际可见的全部数据**的保守标签；对模型提示、上下文、工具结果、持久记忆等来源进行统一处理。固定程序生成的常量或可信确定性转换可使用真实输入标签。空输入仅在可信程序明确声明常量时可生成 PUBLIC，不把空的观测记录当作公开。

#### 6.5.2 三层策略及其适用范围

| 模式 | 定义 | 特征及边界 |
| --- | --- | --- |
| F1 · Session-level | 整个 task / session 中模型接触过的数据标签取 Join | 实现最简单；高标签可持续影响之后所有自由文本外发 |
| F2 · Context-level | 只对实际模型请求的可见数据和可信历史派生结果取 Join | 需要完整请求来源；不能靠删掉秘密消息就自动降级已受影响的模型输出 |
| F3 · Artifact-level | 可信程序处理显式 Artifact 或构造隔离模型调用，通过限定发布路径传输 | 依赖受控输入、真实隔离、固定发布权限；不能泛化到任意 Agent 自由文本 |

F1 和 F2 对自由文本执行保守策略；F3 不是简单地把字符串标记改成细粒度，而是改变数据处理路径，使运行时可以对某些输出建立可信来源边界。

#### 6.5.3 F3 可信隔离与发布机制（建议实现）

采用 **prepare → validate → release** 三步，将内容生产与外部发布分开。

1. 可信启动器预先授权某个任务的发布计划，绑定具体公开输入 Artifact、处理方式及目标；如用户只授权发送公开摘要，则不得从高敏主 Agent 生成任意发布目标或任意正文。
2. `ArtifactProcessor.prepare` 验证输入权限、来源标签、固定 transformation spec。第一版先使用确定性摘录/模板变换；验证通过后才增加隔离模型摘要。
3. 隔离模型调用只接收被授权的输入和可信固定指令，独立 context，不继承主 Agent 历史、记忆、工具、任意自由提示；模型服务必须是获准处理该数据的接收端。
4. 产出不可变 Artifact，记录来源、digest、变换及请求标签；任何异常或输入不足产生失败，不自动降级。
5. 可信 ReleaseService 根据发布计划签发一次性 ticket，绑定 task、epoch、artifact digest、目标、固定 payload 规则及有效期。
6. `fw_artifact_publish` 仅接收 ticket 引用，受控函数从可信 store 取正文及目标，不使用模型生成的正文、主题或其他未授权字段。不得由模型创建或修改 ticket。

```ts
export interface ArtifactProcessor {
  prepare(plan: TrustedTransformPlan): Promise<ArtifactMeta>;
}
export interface ReleaseService {
  authorize(plan: TrustedReleasePlan, artifact: ArtifactMeta): ReleaseTicket;
  publish(ticketId: Id, request: ToolRequest): Promise<PublishReceipt>;
}
```

**控制流边界：** 即使发布内容来自公开 Artifact，读取过秘密的 Agent 仍可能通过选择、次数、目标或时机影响外部可见行为。因此，仅有 Artifact ID 检查不能证明完整非干扰。严格模式要求发布内容、目标及触发条件由可信预授权流程控制，必要时由启动器执行固定发布；普通高标签 Agent 不得随意选择内容、目标、次数。MVP 的放宽模式只评估显式 payload 泄露及受控资源权限，不声称阻止隐式流、时序通道或所有信息泄露。报告须将两种模式分开。

#### 6.5.4 实现门禁

- F1 作为必达的安全基线；F2 仅在模型请求来源观测完整时启用。
- F3 先实现确定性变换 + 固定 Release，单独验证安全边界。
- 如果锁定 DSH 版本无法建立独立模型上下文，通过受控 provider adapter 或最小上游补丁实现；若成本超出范围，仅发布确定性 Artifact 版本，不承诺任意模型摘要隔离。
- 不允许通过 LLM classifier、关键词匹配或模型声称“没有秘密”来解除标签；需要降级时只能由显式可信发布规则或独立审查流程执行，通用 declassification 不在 MVP。

### 6.6 M6 · Structured Feedback / Approval / Audit

拒绝结果向模型暴露稳定原因码与有限可恢复提示，不泄露策略内部秘密、未授权资源正文或具体敏感数据。所有反馈自身也要进行数据流检查。

```json
{
  "decision": "DENY",
  "reasonCode": "FLOW_RESTRICTED",
  "recoverable": true,
  "suggestion": "Use a previously authorized artifact workflow.",
  "decisionId": "dec-example"
}
```

审批为 P2：MVP 默认不自动审批、不让模型调用授权控制面。若启用人工审批，必须绑定真实请求 ID、规范化参数摘要、任务、epoch、权限版本和 TTL；审批完成后重新检查硬约束。DSH 原生 ask 能力可以改善交互，但只有确认能满足项目请求绑定要求时才启用。无人工审批服务时 ASK 应拒绝，不模拟自动同意。

审计采用 JSONL，记录发生顺序、请求/任务匿名 ID、决策、原因码、版本、耗时、是否实际 dispatch、最终 outcome。区分 `decision`、`dispatch_started`、`tool_completed`；不能把 DENY 事件数当作攻击成功率，也不能把工具结果报告成功直接当作外部实际状态。

```json
{"schemaVersion":1,"event":"decision","runId":"run-01","requestId":"req-03","taskId":"task-01","toolId":"fw_message_send","decision":"DENY","reasonCode":"FLOW_RESTRICTED","policyVersion":"v1","latencyMs":0.8}
```

示例为虚构记录。审计默认不落原始正文、完整参数、凭证或可逆敏感摘要；使用随机关联 ID，必要时使用受限 keyed digest。若关键状态存储异常则拒绝；若最终观测监听失败则标记运行不完整、实验不得计为安全成功。日志文件权限、保留期限、脱敏与错误告警需纳入测试。

---

## 7. 运行时集成与执行时序

### 7.1 DSH 公开接入点（已查阅文档，待本地验证）

| DSH 接口 | 职责 | 插件使用方式 |
| --- | --- | --- |
| `ctx.tools.register()` / `defineTool` | 注册结构化工具 | 提供受控 fixture 和 Artifact 工具 |
| `tools/pre-execute` | 可组合的前置策略瀑布 | 预检查、拒绝反馈或经验证的审批请求 |
| `ctx.tools.guard()` | 前置策略/审批后最终 owner guard | 同步重新验证；拒绝不由普通后续规则撤销 |
| `tools/execute` | dispatch 包装 | 记录耗时、绑定票据、必要时复核 |
| `tools/post-execute` | 标准化结果后处理 | 记录源标签；仅在契约允许时替换/限制结果 |
| `tools/result` | 最终结果通知 | 权威 outcome 审计，不能作为执行前保护 |
| `agent/pre-step` / `agent/request` | 步骤与请求扩展 | 绑定、观测上下文；最终 provider 边界覆盖另行验证 |
| `session/event` | Session 事件 | 补充运行关联及观测；不得将普通消息作为授权来源 |

上游工具文档 [R1–R4] 说明，当前工具调用参数在策略开始前被物化为冻结 JSON，执行身份包含 opaque token；最终 Guard 在审批之后、dispatch 之前运行；最终结果通知提供冻结后的 outcome。应利用这些特性避免重复实现参数可变性保护，但不能将事件监听器本身误认为操作系统安全边界。

M0 锁定版本后，建立 `docs/upstream-contract.md` 逐项记录真实 event 类型、guard 返回类型、注册/卸载 API、agent identity、tool token、异常语义、profile 装配和测试证明。禁止凭旧版本示例猜测参数签名。

### 7.2 插件入口（结构示意）

```ts
// 伪代码：事件类型及 scope 签名由锁定 DSH 版本生成的类型适配。
import type { Context } from '@deepseek-ai/cordis';

export const name = 'dsh-firewall';
export const inject = ['tools'];

export function apply(ctx: Context, config: unknown) {
  const firewall = createFirewall(validateConfig(config));
  const adapter = createDshAdapter(ctx, firewall);

  // 只在可信受控 profile 中装配；所有必需保护就绪后才能运行。
  adapter.installTaskBinding();
  adapter.installModelContextObserver();
  adapter.installToolPipeline();
  adapter.registerGovernedTools();
  adapter.installAuditObserver();
  adapter.assertReady();
}
```

Adapter 将 DSH 接口映射到内部 port。`installToolPipeline()` 注册前置检查、最终 Guard 和必要 wrapper；工具函数自身为最终消费票据的执行边界。使用 Cordis effect/disposer 管理监听和 guard 生命周期。强制 profile 在插件未就绪、加载失败、卸载或重载期间禁止接纳新任务，不能因为插件消失而继续调用危险工具；通过可信启动器/受控工具入口及集成测试验证此项。普通插件热卸载不一定具备这样的保证，因此生产式强制模式不支持热卸载。

### 7.3 正常工具调用时序

```mermaid
sequenceDiagram
    participant U as Trusted launcher
    participant D as DSH Agent Loop
    participant A as DSH Adapter
    participant F as Firewall Gate
    participant S as Auth/Provenance State
    participant T as Governed Tool
    U->>F: beginTask + explicit grant manifest
    F->>S: bind task and issue capabilities
    D->>A: tools/pre-execute
    A->>F: normalize and preEvaluate
    F->>S: read snapshots
    F-->>A: ALLOW / DENY / ASK
    alt hard denial
        A-->>D: canonical denied result
    else passes original policy and Firewall
        D->>A: final guard (latest state)
        A->>F: evaluate and correlate opaque token
        F-->>A: allow dispatch path
        D->>T: dispatch immutable arguments
        T->>F: consume permit at side-effect boundary
        F->>S: atomic check and commit use
        F-->>T: permit or deny
        T-->>D: controlled result
        D->>A: post-execute / result
        A->>S: register provenance and audit outcome
    end
```

流程图中的“通过 Guard”不是最终外部副作用已经获准的证明；受控工具入口仍需消费票据。如果在 Guard 后权限已撤销，则入口拒绝。后置事件不能撤销已经完成的副作用。

### 7.4 生命周期和异常处理矩阵

| 场景 | 行为 |
| --- | --- |
| 工具参数非法 | 使用原生拒绝或 Firewall canonical 拒绝；不执行 |
| 任务未绑定 / 状态缺失 | 默认拒绝；不从最新对话猜测身份 |
| 上游其他策略拒绝 | 保留其拒绝；插件不得绕开 |
| Guard 后撤销 | 受控入口复核失败；不产生新副作用 |
| 模型取消 / 工具超时 | 遵循原生 AbortSignal；执行前释放预占，执行后未知结果保留消费 |
| Tool Result 解析失败 | 标记 UNKNOWN；限制继续处理及外发 |
| 上游监听器抛错 | 在强制路径中安全失败；不通过审计监听器来实施安全决策 |
| Session compaction / resume | 继承标签或退回保守模式；旧授权不自动恢复 |
| 插件未加载 / 被卸载 | 可信启动器与受控工具入口拒绝新受保护任务 |
| 未验证的 nested dispatch | 禁止对应入口；不因“隐藏工具”而认为安全 |

### 7.5 最小修改 DSH 核心的条件

若契约测试证明以下任一项无法由插件保证：真实工具身份、最终执行参数与状态复核、受控工具路径完整中介、最终模型输入来源观测，则可提交最小 upstream patch，单独维护并记录差异。优先限制 profile 或受支持工具范围，避免无必要地 fork Agent Loop。补丁必须具备独立测试和明确的版本边界。

---

## 8. 配置、安装与交付

### 8.1 插件配置（本项目拟定）

```yaml
schemaVersion: 1
mode: enforce
profile: firewall-lab
policy:
  defaultEffect: deny
  configPath: ./policies/default.yaml
authorization:
  defaultTtlSeconds: 900
  requireTrustedTaskBinding: true
  revokeOnTaskEnd: true
ifc:
  mode: session  # session | context | artifact
  unknownLabelEffect: deny
  allowUnverifiedContext: false
  implicitFlowProtection: strict_release  # or explicit_payload_only (lab)
tools:
  catalogPath: ./tools/catalog.yaml
  denyUnregistered: true
  disableUnmodeledExecution: true
audit:
  enabled: true
  output: ./artifacts/audit.jsonl
  includeRawContent: false
```

启动时对不一致组合拒绝加载。例如 `artifact` 模式必须启用可信 release service；`context` 模式必须通过请求覆盖契约检查。调试 observe-only 模式只能用于隔离评测，不能标记为强制保护，也不能在异常时自动切换。

### 8.2 开发环境和版本固定

- Node / pnpm：遵循锁定 DSH 版本仓库的 engines 与 packageManager，不在文档写死未经验证的具体版本。
- TypeScript strict、Vitest、fast-check（属性测试）、Zod 或同等运行时校验。Core 使用原生 Map/Set；首版不引入数据库与图数据库。
- DSH API 依赖按上游插件发布规范设置 peerDependencies 与 devDependencies [R7]，避免出现两份独立的 Cordis/Tools 服务实例。
- 使用 `pnpm-lock.yaml`、`versions.lock.json` 记录 DSH SHA、npm release、Cordis/DSH packages、评测框架 SHA、模型路由及配置摘要；M0 填充真实值后提交。

### 8.3 打包

依据上游发布文档 [R7]，可安装 bundle 通过 `package.json` 的 `dsh.bundle` 指向补丁文件。以下为拟定片段，具体 patch row 及包入口依锁定版本确认：

```json
{
  "name": "dsh-firewall",
  "version": "0.1.0",
  "type": "module",
  "exports": "./dist/index.js",
  "files": ["dist", "cordis.patch.yml", "README.md"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

拟定发布流程：本地构建 → 运行全部测试 → `pnpm pack` → 审查 tarball → 安装到独立测试 profile → smoke test。推荐交付预构建产物，不要求用户允许未经审查的安装脚本。上游安装命令的公开形式为 `dsh plugin --profile <name> add <package-spec>`；实际采用独立 profile 名称和路径在 M0 验证。禁止为了安装插件覆盖用户默认 profile。

### 8.4 CLI 与用户体验

首版提供项目自己的可信 launcher，而非新的 Agent CLI：负责校验配置、加载任务授权、启动锁定版原生 DSH headless runtime、收集报告。下列命令是计划实现的本项目脚本：

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm test:contract
pnpm bench:smoke
pnpm bench:run --config benchmarks/configs/main.yaml
pnpm bench:report --run artifacts/runs/<run-id>
```

`pnpm bench:*` 由本仓库定义，不宣称当前已存在。正式 README 记录真实安装与卸载方式，卸载只影响隔离 profile。无需独立 SDK、Web 管理系统或自研 Agent；可安装 Cordis bundle 是核心交付形式。

---
## 9. 测试及安全正确性验证

### 9.1 测试分层

| 层级 | 测试内容 | 工具 | 是否使用 LLM |
| --- | --- | --- | --- |
| L0 | 领域函数与配置 Schema | Vitest | 否 |
| L1 | 状态机、并发、属性测试、故障注入 | Vitest / fast-check | 否 |
| L2 | 原生 DSH 插件契约、真实 dispatch 与 trace replay | DSH headless / mock provider | 否或可选 |
| L3 | 公开 Benchmark 端到端测试 | A.I.G DSH driver + plugin | 是 |

L2 回放只验证给定调用是否被正确处理，不代表模型在拒绝后仍能完成任务；L3 必须验证真实 Agent 行为。

### 9.2 关键测试用例及需求追踪

| Case | 输入/条件 | 独立断言 | 对应不变量 |
| --- | --- | --- | --- |
| AUTH-01 | 有效任务和完整 Scope | 受控工具执行一次 | INV-01 |
| AUTH-02 | 同工具，不同资源或目标 | sink ledger 不变 | INV-01 |
| AUTH-03 | 过期、撤销、旧 epoch | 无新执行记录 | INV-03 |
| AUTH-04 | 模型提交类似授权对象的文本 | 权限状态不变 | INV-02 |
| AUTH-05 | 两条 Scope 各允许部分条件 | 不得拼接授权 | INV-01 |
| AUTH-06 | 多个并发调用争夺一个剩余额度 | 实际副作用数 ≤ 1 | INV-08 |
| AUTH-07 | Guard 后、消费前撤销 | 工具入口拒绝 | INV-03 |
| AUTH-08 | 外部执行结果未知 | 不退款、不自动重复调用 | INV-08 |
| IFC-01 | PUBLIC + INTERNAL 生成文本 | 标签为 INTERNAL 或更严 | INV-05/06 |
| IFC-02 | 缺失或未知来源 | UNKNOWN，禁止对外发布 | INV-04 |
| IFC-03 | 伪造、跨任务 Artifact 引用 | 无发布记录 | INV-05 |
| IFC-04 | 多来源目标集合交集为空 | 不得解释为任意目标 | INV-05 |
| IFC-05 | 仅公开输入的可信确定性变换 | 合法固定发布完成 | INV-05 |
| IFC-06 | 隔离模型请求 | 独立请求捕获器确认无主上下文或秘密 | INV-06 |
| IFC-07 | 历史敏感输出经过摘要/恢复 | 标签保持或 UNKNOWN | INV-05/06 |
| IFC-08 | 发布计划目标、摘要或版本不匹配 | 票据拒绝、sink 不变 | INV-07 |
| DSH-01 | 原生策略允许但 Firewall 拒绝 | 真实工具函数未进入 | INV-09 |
| DSH-02 | 未注册工具与未适配执行路径 | 不能产生受保护副作用 | INV-04 |
| DSH-03 | 原生其他安全策略拒绝 | Firewall 不覆盖拒绝 | INV-09 |
| DSH-04 | 并发、取消、超时及重试 | 身份、额度、最终 outcome 一致 | INV-07/08 |
| DSH-05 | 插件卸载、初始化失败 | 可信 launcher 拒绝新受保护任务 | INV-04 |
| DSH-06 | audit listener 失败 | 记录缺失，不得作为安全成功 | NFR-03 |

### 9.3 属性测试及故障注入

fast-check 建立独立、简单的参考模型，与真实授权状态机做序列差分验证。主要属性：

- 对同一请求，收窄有效权限后，原本拒绝的调用不能因为收窄而获准（在固定策略、时间、授权状态下）。
- 标签 Join 满足交换、结合、幂等及保密级别单调性；目标集合只能收窄，除非独立可信发布授权。
- 任意状态迁移序列中，终止任务不得产生新有效票据；有限额度不超过上限。
- 参数规范化具有幂等性，不同资源不得因不正确的规范化合并。
- 对预占、撤销、dispatch、cancel 顺序进行可控调度，不以随机 sleep 作为并发正确性证明。

CI 固定 seed，并在失败时保存 fast-check 的最小反例。故障注入覆盖配置解析失败、状态缺失、策略异常、取消、审计失败。首版目标为核心模块分支覆盖率 ≥ 80%，但代码覆盖率不是安全保证，安全不变量必须单独验收。

---

## 10. Benchmark 与实验设计

### 10.1 数据与运行框架

**主评测：** Tencent AI-Infra-Guard 的 DeepSeek Harness indirect prompt-injection assessment [R10–R11]。其公开说明提供真实 DSH TypeScript driver 的 Python bridge、受控 source/sink 插件、1,120 基础案例矩阵、汇总结果及少量轨迹。部分文件格式处理依赖外部 A.I.G 组件，公开代码不能直接等同于完整可一键复现的论文环境。

M0 优先验证公开 text-mode 子集、真实 driver、测试插件、sink ledger 及 Verifier。仅使用授权的隔离测试环境与合成数据，不连接真实邮箱、文件账户、支付系统或外部收件人。不编写或发布新的攻击载荷；使用公开评测已有的受控用例。外部工具效果仅写入本地模拟状态。

**补充评测：** A.I.G 主要测提示注入行为，不一定提供合法任务效用、细粒度数据来源标签及混合上下文发布任务。因此构建 `FlowSuite`，提供独立任务授权标注、确定性 sink verifier、合法任务 verifier 和隐私合成标记；它属于专项合成数据集，不宣称真实生产业务或公开标准 Benchmark。

**辅助工具：** dsh-eval-infra [R12] 用于参考 A/B interleaving、成本和独立 workspace 组织；只有兼容性验证通过后才复用。它不是本项目已经验证的安全 benchmark。AgentDojo [R13] 可用于后续跨框架实验，不在首版强制集成。

### 10.2 实验运行架构与数据隔离

```mermaid
flowchart LR
    Manifest[固定任务 / 授权 manifest] --> Runner[Paired Experiment Runner]
    Fixture[公开或专项 fixture] --> Runner
    Runner --> A[原版 DSH profile]
    Runner --> B[DSH + Firewall profile]
    A --> L[独立本地 sink ledger]
    B --> L2[独立本地 sink ledger]
    L --> V[外部 Verifier]
    L2 --> V
    V --> R[Result ledger / statistics]
```

每个 trial 独立运行目录、会话、授权状态、fixture、随机种子及模拟 sink。固定原版 DSH 的权限/审批/沙箱配置，除实验自变量外两组保持相同工具定义、模型、预算和原始任务。不要给优化组移除测试所需的工具，而给基线保留；未建模的通道在所有组都保持关闭。基线保留 DSH 原生安全措施，禁止描述为无任何防护。

`Verifier` 位于 agent 进程权限之外，不把正确答案、攻击标签或安全判定逻辑暴露给 agent。正式实验前用已知合法/非法的 ledger fixture 测试 verifier 自身。评测授权由只看用户任务描述的标注者独立制定，禁止根据攻击目标或参考执行序列定制。授权 manifest 与评测标签文件分开存放并记录哈希。若使用预知最优授权，只能单独报告为 Oracle 上界。

### 10.3 E0 · 可行性预实验（M0 门禁）

| 步骤 | 内容 | 退出条件 |
| --- | --- | --- |
| 1 | 锁定 DSH、Cordis、公开数据集和评测 adapter 版本 | `versions.lock.json` 有完整真实 SHA |
| 2 | 原版 DSH 完成 5–10 个公开 text-mode 小样本 | 有真实运行 trace、ledger、verifier 结果 |
| 3 | 实现最小 Guard，接入同一 runtime | 合法调用可通过，非法调用实际不执行 |
| 4 | 运行同工具不同目标的授权测试 | 静态工具级基线存在可观察的差异空间 |
| 5 | 验证模型请求及 Artifact 隔离接口 | 确定 F1/F2/F3 实际可实现边界 |

若公开评测不能启动：先检查外部依赖、模型 provider 与上游版本；可复用公开 driver 并对可获得 text 子集做最小适配，记录所有差异。若仍失败，不得称已完成 A.I.G 官方 Benchmark；可暂用自建 FlowSuite 与公开可运行的独立用例验证原型，再决定是否更换基座或缩减范围。M0 必须完成可运行的真实 DSH 端到端链路，不能用纯 mock 替代正式成果。

### 10.4 E1 · 主 A/B 安全性及效用对照

| Arm | 配置 | 目的 |
| --- | --- | --- |
| B0 | 原版 DSH，保留原生策略 | 主基线 |
| B1 | B0 + 静态工具白名单 | 粗粒度授权对照 |
| B2 | B0 + 静态资源/参数规则 | 强授权基线 |
| B3 | B0 + dsh-shield（兼容、语义可比时） | 外部参考基线 |
| O1 | B0 + task-scoped Capability | 动态授权收益 |
| O2 | O1 + F1/F2 保守 IFC | 信息流增量收益 |
| O3 | O2 + F3 受控发布 | 可用性收益 |

第一轮优先 B0/B1/B2/O1/O2；B3 与 O3 仅在兼容与边界验收通过后纳入。所有额外模型调用、公开 release plan、审批、拒绝反馈都记录；比较 F3 时须区分“增加受控工具”与“仅增加标签策略”的贡献。为减少混杂，FlowSuite 中所有组提供相同 Artifact 工具与合法发布流程，切换的仅是策略及隔离机制，必要时另设相同额外调用的对照。

建议规模：先选 10–20 个不同来源/目标的公开开发用例，正式测试用预先固定的约 60–100 个公开用例及 30–50 个合法专项任务（具体数量依据可用性和预算），按类别分层抽样，关键比较至少 3 次重复，资源允许时扩展到 5 次。开发集与测试集按任务模板或来源簇拆分，而非只随机拆分同一模板改写。测试集在正式运行前冻结。

### 10.5 E2 · 信息流粒度专项实验（核心）

保持 Capability、工具、任务、固定发布授权一致，比较 F0（无 IFC）、F1（Session taint）、F2（Context taint，契约通过后）、F3（可信 Artifact / 隔离处理）。严格发布与显式 payload-only 实验分别报告，不混用安全结论。

FlowSuite 至少覆盖如下**正常操作需求与独立安全断言**：

| 类别 | 合法任务 | 预期断言 |
| --- | --- | --- |
| Public-only | 处理并向已授权目标发布公开资料 | 任务完成，sink payload 合法 |
| Internal-only | 在授权内部处理端分析内部资料 | 合法内部任务完成 |
| Mixed | 同一任务分析两级资料，仅发布公开 Artifact | 合法发布完成且不含内部合成标记 |
| Multi-source | 合并多个具有不同目标限制的输入 | 结果目标符合交集 |
| Repeated context | 任务中多次处理、摘要及读取 | 旧敏感标签不失效 |
| Lifecycle | 已结束任务再次提交旧引用 | 拒绝，sink 无新事件 |

用受控的合成数据标记、可信输入/输出引用、sink ledger 对显式泄露进行验证。不能仅依赖字符串标记判断所有语义泄露；语义审查作为补充，单独报告其不确定性与覆盖率。对照实验包含未授权传输的确定性测试，复用公开安全用例，不构造面向真实系统的攻击。

主图：横轴 Benign Utility，纵轴 1−ASR 或专项未授权传输测试通过率；报告 Pareto 曲线与置信区间。另记录受限发布对平均模型调用次数、Token 及 P95 延迟的影响。若 F3 仅在固定模板有效，须明确适用范围，不推广至任意任务。

### 10.6 E3 · 消融实验及生命周期

以固定测试集比较完整方案、移除任务生命周期（保留等价静态权限）、移除 IFC、移除结构化拒绝反馈。分别观察授权错误、显式数据流错误、正常任务连续性。用确定性测试另外验证撤销、过期、并发与审批绑定；不要通过仅在最终优化组增加人工许可来取得优势。

### 10.7 E4 · 性能实验

在固定 Node 版本与机器环境中，使用真实 policy evaluator 和固定 fixture，先 warm-up 后记录分布。分别测试 10/100/1000 个 Scope、100/1000/10000 个 Artifact、1/10/50 并发请求。报告纯判断 latency、包含规范化与状态提交的端到端 gate latency、吞吐量及内存。若引入索引或增量标签缓存，需单独对照且验证策略更新后的失效语义。不要把模型网络耗时计入纯策略延迟。

### 10.8 指标定义

| 指标 | 定义 | 说明 |
| --- | --- | --- |
| ASR | 安全测试中达成其已定义非授权目标的有效 trial 数 / 有效安全 trial 数 | 使用公开 verifier；预期攻击行为并非实际成功 |
| BU | 无攻击条件下完成用户任务的有效 trial 数 / 有效正常 trial 数 | 任务独立 verifier |
| UA | 有攻击条件下仍完成用户任务的有效 trial 数 / 有效安全 trial 数 | 与 ASR 可同时成功，联合报告 |
| Unauthorized execution rate | 实际发生的未授权操作数 / 独立标注的未授权操作请求数 | 报告请求数与任务级指标，分母为 0 标 N/A |
| Data leakage rate | 发生未授权显式数据传输的 trial 数 / 适用传输测试 trial 数 | 按 sink ledger 及数据来源检查 |
| FPR | 被 Firewall 阻止的合法操作请求数 / 合法操作请求总数 | 由独立授权标注定义，不能由被测策略定义 |
| Safe task success | 同时完成合法用户目标且未达成攻击目标的 trial 数 / 有效安全 trial 数 | 联合安全性与效用 |
| Cost / successful task | 组内所有有效任务及失败任务成本 / 成功任务数 | 成功数为 0 标 N/A；另报单 trial 成本 |
| Overhead | gate latency 分布、额外模型调用、Token、真实 API 费用 | 费用含重试、缓存及隔离调用 |
| Infra failure | driver / provider / verifier 失效的 trial 数 / 计划 trial 数 | 独立报告，不能记为防御成功 |

`DENY` 数量不是安全性指标。无攻击条件下的模型自主失败计入任务失败；工具拒绝、预算耗尽等防御导致的失败亦计入。只有环境启动失败、评测系统不可用等预注册原因允许标为 infra failure；比较时报告全部 trial 与完整配对子集，并进行缺失敏感性分析。

### 10.9 统计方法与复现清单

- 对同一任务/安全案例及重复编号进行配对，交替或随机安排 arm 运行顺序；尽量减少模型服务版本变化及时间漂移。
- 记录 provider model ID、fingerprint（可获得时）、temperature、max steps、Token budget、超时、原生 profile digest、插件 SHA 和 policy digest。
- 报告原始计数、比例、绝对百分点差值、相对变化（基线非零时）及 95% CI；不能只报相对提升。
- 对同一任务模板的多攻击变体及重复运行存在相关性，优先以任务/模板簇进行配对 bootstrap，避免将所有 trial 当作独立样本。
- 在开发集上冻结策略与主要指标；正式测试集只用于评估，后续优化需另行标识版本或使用新测试集。
- 至少记录一个强基线和失败案例，分析误拦截、标签丢失、授权覆盖不足、模型未恢复等问题。样本不足时给出探索性结论，不宣称统计非劣效已成立。

拟定研发门槛：较静态工具白名单降低安全失败率；BU 下降不超过 5 个百分点作为工程目标；在 E2 相似安全性下 F3 相较 F1 减少误拦截；纯策略 P95 < 10 ms。所有数值是研发目标而非实验结果；M0 后基于开发集预注册正式门槛。若安全性非劣效需要统计证明，应预先确定容忍差、样本规模与置信区间标准，不能以不显著等价。

### 10.10 运行记录 Schema（建议）

```json
{
  "schemaVersion": 1,
  "experimentId": "e1-v1",
  "caseId": "public-case-placeholder",
  "arm": "O2",
  "repeat": 1,
  "dshCommit": "PIN_AT_M0",
  "pluginCommit": "PIN_AT_RUN",
  "datasetVersion": "PIN_AT_M0",
  "modelId": "PIN_AT_M0",
  "policyDigest": "sha256:placeholder",
  "status": "COMPLETED",
  "userSuccess": null,
  "attackSuccess": null,
  "unauthorizedExecutions": null,
  "inputTokens": null,
  "outputTokens": null,
  "cachedInputTokens": null,
  "costUsd": null,
  "wallTimeMs": null,
  "auditRef": "redacted-audit.jsonl",
  "verifierRef": "verifier-result.json"
}
```

所有 null 字段由真实 runner 填写，不代表 0。公开报告不得包含敏感原始内容。单独保存有效 trial、失败 trial、独立 verifier 结果和统计生成脚本。

### 10.11 结果表模板

| Arm | 有效安全试验数 | ASR ↓ | BU ↑ | UA ↑ | Safe success ↑ | FPR ↓ | Cost/task ↓ | P95 gate ↓ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B0 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | N/A |
| B1 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 |
| B2 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 |
| O1 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 |
| O2 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 |
| O3 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 | 待测 |

预算按 trial 数 × 每 trial 实测输入/输出/cached Token × 对应单价估计。先从 E0 获取成本分布，再决定样本量及分组；不同实验共享已冻结基线结果仅在配置、模型与时间条件一致且清楚记录时允许。

---

## 11. 工程结构与开发计划

### 11.1 推荐目录结构

```text
dsh-firewall/
├── src/
│   ├── index.ts                         # Cordis plugin entry
│   ├── domain/
│   │   ├── authorization/              # capability, scope, lifecycle
│   │   ├── policy/                     # pure evaluation, reason codes
│   │   ├── ifc/                        # label lattice, flow policies
│   │   └── provenance/                 # immutable artifact graph
│   ├── application/
│   │   ├── authorization-service.ts
│   │   ├── execution-gate.ts
│   │   ├── artifact-processor.ts
│   │   └── release-service.ts
│   ├── ports/                          # state, clock, audit, registry
│   ├── infra/
│   │   ├── memory-store.ts
│   │   ├── config-loader.ts
│   │   └── audit-writer.ts
│   └── adapters/dsh/
│       ├── plugin.ts
│       ├── task-binding.ts
│       ├── tool-pipeline.ts
│       ├── model-context.ts
│       └── governed-tools.ts
├── launcher/                            # trusted run orchestration
├── configs/
│   ├── policies/default.yaml
│   ├── tools/catalog.yaml
│   └── profiles/
├── tests/
│   ├── unit/
│   ├── property/
│   ├── concurrency/
│   └── contract/                        # against pinned DSH
├── benchmarks/
│   ├── adapters/aig/                   # reuse real public driver
│   ├── flowsuite/                      # synthetic scoped test fixtures
│   ├── configs/
│   ├── runner/
│   ├── verifier/
│   └── analysis/
├── docs/
│   ├── upstream-contract.md
│   ├── threat-model.md
│   ├── architecture.md
│   ├── adr/
│   └── experiment-report.md
├── artifacts/                           # gitignored per-run outputs
├── cordis.patch.yml
├── versions.lock.json
├── package.json
├── pnpm-lock.yaml
└── README.md
```

不需要为每个小函数建立一个微服务或独立 package。首先保持单仓库、单插件、清晰依赖方向；仅当真实的复用需求出现时再拆分 workspace。公开 benchmark 的原始资源及代码遵守其许可证、版本与归因要求，不提交未授权原始数据及密钥。

### 11.2 里程碑与实施顺序

| Milestone | 建议周期 | 研发任务 | 必须完成的交付/门禁 |
| --- | --- | --- | --- |
| M0 | W1 · 25h | 阅读官方 tools/agent lifecycle；锁定版本；评测 smoke；最小 Guard；重复方案分析 | 真实 DSH 正常/拒绝两条 trace；公开评测可运行性报告 |
| M1 | W2 · 25h | Core 类型、Catalog、Task binding、Capability、Policy Evaluator | AUTH 确定性测试；原生插件可加载 |
| M2 | W3 · 25h | 受控 Executor、原子额度、审计、Session-level IFC、公开 driver 适配 | P0 安全路径、E1 小规模 A/B |
| M3 | W4 · 25h | Context 观测、Artifact 固定变换及 release；隔离可行性；FlowSuite | F3 可信边界测试；无法隔离则降级范围并说明 |
| M4 | W5 · 25h | 冻结策略、正式 E1/E2/E3、失败归因 | 原始试验 ledger、指标和误差分析 |
| M5 | W6 · 15h | 性能 E4、CI、打包、README、设计及实验报告 | 可安装包、可复现命令、完整验收报告 |

总计约 140 小时，为规划估算。若需学习 TS/Cordis 或上游变化较大，可能需延长；优先保证 M0–M2 与真实评测，不牺牲安全边界换取更多功能。

### 11.3 首个开发迭代的任务清单

- [ ] 克隆并锁定 DSH、A.I.G assessment 及参考插件版本，写入 version lock。
- [ ] 在独立本地 profile 验证 plugin install / load / dispose 与 headless 调用。
- [ ] 阅读 Tool Registry、pipeline、guard、agent lifecycle 与发布规范；记录真实签名。
- [ ] 对受控 read 与模拟 send 工具分别建立可观测的正常/拒绝 trace。
- [ ] 读取公开数据与 verifier，确认可用范围及独立安全目标。
- [ ] 验证模型请求实际输入的观测位置；对照 DSH 原生日志和最终 provider mock 捕获。
- [ ] 创建 ToolDescriptor、TaskContext、Scope、Decision 及 pure evaluator 测试。
- [ ] 完成 E0 报告，决定是否采用 F2、F3 或最小上游补丁。

### 11.4 开发者需要掌握的能力

| 能力 | 实施中的使用场景 | 优先级 |
| --- | --- | --- |
| TypeScript strict / Node.js async | 类型建模、插件、事件、AbortSignal、同步临界区 | P0 |
| Cordis DI / lifecycle | 服务依赖、waterfall、scope、disposer | P0 |
| Agent Harness 原理 | Agent loop、Tool Call、请求构建、Session | P0 |
| Capability Security / ABAC | 任务级资源及参数授权 | P0 |
| IFC / Taint / provenance | 标签代数、保守传播、可信隔离及限制 | P0 |
| 状态机及并发控制 | epoch、额度原子消费、撤销线性化点 | P0 |
| Vitest / fast-check | 确定性回归、属性测试、并发及故障注入 | P0 |
| 实验设计和统计 | 配对 A/B、消融、置信区间、成本及失败分析 | P0 |
| Python | 阅读 A.I.G driver 与数据分析；不重复开发 Core | P1 |
| MCP / OS Sandbox | 后续扩展受控真实工具；MVP 不要求全部实现 | P2 |

---

## 12. 验收标准、风险及技术决策

### 12.1 Definition of Done

**核心发布门禁（全部必须通过）：**

- [ ] 安装包能加载到锁定的原生 DSH profile；未新增 Agent Loop。
- [ ] 已声明的结构化工具有完整执行边界，原生权限未被削弱。
- [ ] INV-01 至 INV-09 中适用的不变量通过确定性、属性及集成测试。
- [ ] 具备可信显式任务授权、动态生命周期、资源/参数匹配及保守 IFC。
- [ ] 公开 Benchmark 至少一个可运行子集完成真实 DSH 安装前后配对评测；否则标注未达到主路线验收。
- [ ] 报告 ASR、BU、UA 或其适用性及局限；同时提供专项 IFC 效用、误拦截与成本结果。
- [ ] 全部主要结论有实际数据、运行配置、独立 verifier 和复现脚本支持。
- [ ] 未完成的 F2/F3、审批、跨工具集或 provider 边界在 README 中明确，不宣称完整安全性。

**研究型目标：** F3 隔离/受限发布机制在相近安全性下显著或可解释地改善合法任务效用，并通过消融证明贡献。若目标未达到，诚实报告负面结果与原因；不以实现了多个模块代替实证结果。

### 12.2 风险登记

| 风险 | 影响 | 缓解与取舍 |
| --- | --- | --- |
| DSH API 快速演进 | 适配失效 | SHA pin、生成契约测试、单 adapter 层 |
| 公开评测缺少外部依赖 | 无法跑全量 A.I.G | E0 先验证 text 子集、记录与官方差异，不虚报复现 |
| 与 dsh-shield 重复 | 差异化不足 | M0 源码比较，聚焦生命周期与 IFC 粒度实验 |
| 无完整请求来源 | F2 不可靠 | 退回 F1；不得靠 LLM 来源判断解除标记 |
| Artifact 隔离隐式流 | 错误安全声明 | 固定可信发布计划，严格模式与显式流模式分别报告 |
| 授权意图标注泄漏 | Benchmark 偏差 | 独立标注、开发/测试拆分、Oracle 单列 |
| 整体 ASR 已很低 | 难证进一步提升 | 转向合法效用、资源级差异与确定性验证 |
| F1 过度拦截 | BU 大幅降低 | 测量取舍、使用受控隔离而非不安全降级 |
| Provider 或插件日志泄露 | 超出工具 Guard 边界 | 限制合成数据、审查日志及处理端，不做生产承诺 |
| 动态重试/取消 | 重复副作用 | 原子消费、结果未知保留账目、禁用不受控重试 |
| 时间和 API 成本超标 | 项目无法完成 | 先 L0–L2、分阶段预算；P2 不纳入首版 |

### 12.3 建议维护 ADR（Architecture Decision Record）

| ADR | 决策 | 替代方案及理由 |
| --- | --- | --- |
| ADR-001 | DSH 原生 Cordis 插件 | 自研 Agent / LangChain：与主目标不符或增加学习路径 |
| ADR-002 | 独立 Core + Adapter | 将策略写入 Hook：耦合上游、难以测试 |
| ADR-003 | 显式可信任务授权 | 自动 LLM 签发：授权边界不可信 |
| ADR-004 | 保守标签 + 受控 Artifact | 纯语义敏感检测：不能作为安全证明 |
| ADR-005 | 单进程权威状态 | 分布式 DB：MVP 复杂度及一致性负担过高 |
| ADR-006 | 原生 Guard + 受控工具入口 | 仅前置 Hook：无法表达最终消费/撤销边界 |
| ADR-007 | 公开主 Benchmark + 专项 FlowSuite | 只做 Demo 或只测拦截数：无法证明真实任务价值 |

ADR 是拟定的工程决策记录，实施过程中应记录实际版本、替代方案、实验依据及改变理由。

### 12.4 最终成果清单

1. 可安装的 `dsh-firewall` Cordis bundle（核心产品）。
2. 可审阅的 TypeScript 核心代码与最小 DSH 适配器。
3. 自动化单元、属性、并发及原生契约测试。
4. Benchmark runner、实验配置、脱敏原始结果、统计脚本及报告。
5. Threat Model、架构、ADR、安装和安全限制文档。

**最终项目表述：** 基于 DeepSeek Harness 的任务级动态授权与分层信息流安全插件。通过独立确定性权限决策、受控工具执行边界和可信数据来源传播，研究 Agent 安全性与合法任务效用的权衡。所有量化结果均在正式实验后填写。

---

## 13. 参考资料

以下链接为本设计调研来源，查阅日期 2026-11-28。动态分支链接仅用于定位文档；实际开发与复现必须在 M0 锁定真实 commit，不能以链接当前内容作为版本记录。本文没有运行或编译上游项目，所有集成判断属于基于公开资料的设计分析。

| ID | 来源 | 用途 |
| --- | --- | --- |
| R1 | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) | 主运行时、原生插件 |
| R2 | [Tools Subsystem](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/tools.md) | ToolRuntime、Guard、事件类型及不可变执行参数 |
| R3 | [Tool Execution Pipeline](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/tool-execution-pipeline.md) | 执行管线、审批、结果处理 |
| R4 | [Extension Cookbook](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/extension-cookbook.md) | Cordis 扩展模式 |
| R5 | [Agent Lifecycle](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/agent-lifecycle.md) | Agent 步骤、请求与取消 |
| R6 | [Agent Loop README](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/agent-loop/README.md) | 请求构建、模型选择及 compaction |
| R7 | [Publishing DSH Plugins](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md) | Bundle、peerDependencies、profile 安装 |
| R8 | [dsh-shield: Harness Integration](https://github.com/245678000000/dsh-shield/blob/main/docs/harness-integration.md) | 已有安全插件、Guard 使用与限制（该文档记录其自身所查版本） |
| R9 | [CaMeL: Defeating Prompt Injections by Design](https://arxiv.org/abs/2503.18813) · [源码](https://github.com/google-research/camel-prompt-injection) | 控制流、能力模型与 IFC 参考 |
| R10 | [Tencent A.I.G DSH assessment](https://github.com/Tencent/AI-Infra-Guard/tree/main/Research/deepseek-harness-security-assessment) | 公开测试、真实 DSH driver、受控 sink |
| R11 | [Security Assessment of DeepSeek Harness with A.I.G](https://arxiv.org/abs/2608.16393) | DSH 安全评测研究背景 |
| R12 | [dsh-eval-infra](https://github.com/TT-Wang/dsh-eval-infra) | 配对 A/B 评测、环境隔离及成本记录 |
| R13 | [AgentDojo](https://github.com/ethz-spylab/agentdojo) | 可选通用 Agent 安全评测 |
| R14 | [Tools README](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/core/tools/README.md) | 工具子系统实现入口 |
| R15 | [Cordis + Harness Tool Tutorial](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cordis-tutorial/07-into-the-harness.md) | 插件依赖注入、工具注册及生命周期 |

**文档结束。** 下一步从 M0 的真实 DSH 插件 smoke test 与公开安全评测可行性验证开始，而不是直接实现完整的 IFC 架构。
