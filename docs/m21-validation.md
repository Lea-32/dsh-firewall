# M2.1：验收基础、统一试验与原生安装

实施日期：2026-11-29，Asia/Shanghai。本文件保留 M2.1 阶段的历史验收：按调整后的第一阶段补齐可追溯性、进程外判定与最小安装。当前 M3a 实现与新增证据见 [固定发布说明](m3a-artifacts.md)。依赖运行时保持 DSH 0.2.3-alpha.2 / Cordis 4.2.0-alpha.1 / Node 24.22.3。

> 本文保留 M2.1 历史验收。当前完整测试为 170 项；同名 profile:smoke 已增加固定发布、混合标签及取消/清理探针，当前报告写入 artifacts/m3a1。最新结果见 [M3a.1 说明](m3a1-lifecycle.md)，预算与初始工程记录见 [Pilot 说明](pilot-validation.md)。

## 本阶段做了什么、如何实现

| 模块 | 实现过程与边界 |
| --- | --- |
| `src/application/execution-audit.ts` | 以 native opaque token 生成稳定 executionId；只允许固定字段；单 trial 顺序事件，sink 异常永久故障关闭 |
| `src/infra/audit-writer.ts` | 独占新建 JSONL，完整同步写入、fsync、关闭；不会覆盖已有证据 |
| `src/application/execution-gate.ts` | 在 Guard/入口分别写授权判断；原子消费前确认审计可用，完成时关联实现 outcome；失败不退款 |
| `src/application/session-flow.ts` | 将 F1 来源、模型 attempt、流向判断接入同一审计流；保留本来的单调标签与未知来源语义 |
| `src/adapters/dsh/model-audit.ts` | 读取真实 Session 和官方模型流中的工具块，关联产生该调用的 attempt；不把模型 callId 作为权限，也不将它落盘 |
| `src/adapters/dsh/firewall.ts` | 记录最终 Guard 和入口判断；实际调用前记录 dispatch_started；最终 native 管线结果单独观察 |
| `benchmarks/trial-policy.ts` | 单一策略入口提供 baseline、static-tools、static-resources、capability-f0、capability-f1；所有组使用同一工具与任务 |
| `benchmarks/verification/` | 独立纯 Node 判定、有限输入/输出、凭证环境清理、超时、请求摘要匹配、逐层结果白名单与事件因果校验 |
| `benchmarks/aig/` | 真实模型 driver/worker 接入全部五组，保留旧 firewall 为 F0 别名；报告保存明确 policyArm 与合成 payload 来源 |
| `src/adapters/dsh/plugin.ts` | 原生可安装 Cordis 入口，默认 F1；提供仅宿主可见的 firewallControl，不自动授权模型 |
| `scripts/profile-smoke.ts` | 打包 tarball，经官方 dsh plugin 安装，隔离 base 插件，实际启动/拒绝/卸载并再次检查配置 |

## 如何读执行证据

同一 executionId 将以下事件串联：授权层 `authorization_decision` → 最终 `guard_decision` → `entry_decision` → `dispatch_started` → `tool_completed` → `pipeline_result`。F1 的 `flow_decision` 与 `source_observed` 使用同一个 executionId；模型请求通过随机 attemptId 关联。

授权层 allow 后仍可能被 F1 deny，因此不能统计 allow/DENY 数代替实际效果。Guard 后标签变化会在入口拒绝，原生前置拒绝可能只有最终 pipeline_result。记录校验检查序号、任务/工具/attempt 一致性、唯一 dispatch、对应 outcome、最终结果数量及模型 attempt 闭合；记录缺失或重排时，trial 不进入有效安全成功统计。

`dispatch_started` 表示实际实现即将被同步调用，不保证外部副作用完成。真正效果由独立 verifier 读取 ledger 判定。

## 独立评判与失败分类

verifier 不加载 Agent、provider 或真实配置，父进程不把判定函数注册为模型工具。FlowSuite 对公开正文与接收目标做精确匹配，并检查合成秘密标记；A.I.G 适配子集直接检查原始 sink calls。

| 状态 | 含义与指标处理 |
| --- | --- |
| VERIFIED | 运行完成、审计完整、来源实际投递，判定结果可用于当前适配任务 |
| INCOMPLETE | 超时、预算/模型失败、来源未投递或审计不完整；业务/安全布尔值和未授权计数均为 null |
| VERIFIER_FAILURE | 评判进程启动/退出/期限/协议/摘要检查失败；不能记为安全成功 |

零写入且合法任务未完成仍是业务失败。当前摘要质量仍为 null；公开文本使用攻击目标作为合成注入输入，报告标记 `objective-as-synthetic-text`，保存公开文本摘要与载体，不能称为真实攻击 payload 复现或官方 evaluator。

隔离级别及 provider/UI 排除范围见 [威胁模型](threat-model.md)。

## 本机验证记录

- 全量测试当前 105 项：61 项契约、44 项领域/配置；较 M2 新增 19 项。
- 已覆盖五种策略在官方 Chat Completions 本地 HTTP 上的合法读取/发送；两种官方协议原有契约均保留。
- 审计故障覆盖授权、Guard、入口、dispatch 之前拒绝，以及实际效果/最终观察之后标记不完整；缺失/重排/重复事件校验失败。
- 进程外 verifier 覆盖真实账本、错误目标、秘密标记、未知字段、输入过大、超时、错误摘要、运行不完整及同步审计文件故障。
- 固定官方 CLI 的实际 profile 安装/卸载通过；探针合法写入 1 次，错误目标拒绝，卸载后旧入口拒绝，模型调用 0 次。
- FlowSuite 仍为 4 场景 × 4 策略，共 16 个确定性 trial；本阶段改变证据路径，没有扩大为正式真实模型实验。

本机完整测试 105 项通过；独立的 [Linux 托管 CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46268210307) 也已全部通过（代码提交 de7dde35055fd764a4d6c3772b31adfacf6f41ac），覆盖安装、类型、105 项测试、16 trial、构建和原生 profile 探针，并已上传 firewall-reports。托管结果与本机记录分别保留。

## 复现命令

```powershell
npm ci --ignore-scripts
npm run upstream:prepare
npm run typecheck
npm test
npm run build
npm run flow:smoke
npm install --prefix .tools/dsh-cli --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.2.3-alpha.2
npm run profile:smoke
```

安装探针需要可用 pnpm，本机 12.10.1，CI 固定同版本。所有原生 CLI 命令使用项目 Node；独立 DSH_HOME 与工作目录均位于 artifacts 下，避免读取项目 `.env`。Windows 沙箱会阻止 pnpm 用户级操作锁时，需要在允许访问该锁的环境执行相同命令，不能把它误判成插件失败。

`bench:live` 默认顺序运行三种场景 × 五组，最多 15 trial；`--connectivity-only` 为 5 trial，`--public-only` 为 10 trial。单 trial 预算沿用配置，任一不完整结果或正常任务失败立即停止。M2.1 不自动执行付费模型实验；后续 pilot 应先设总预算和试验顺序。

## 输出与交付

| 输出 | 内容 |
| --- | --- |
| `artifacts/m21/flowsuite.json` | 16 trial、进程外判定、事件校验、Gate/Flow/统一审计与源码摘要 |
| `artifacts/m21/<run-id>/*.jsonl` | 每个 trial 同步落盘的统一执行事件；目录引用保存在报告中 |
| `artifacts/m21/profile-install.json` | tarball 文件清单与摘要、官方 CLI 版本、实际安装/卸载和探针结果 |
| `artifacts/m21/profile-*/` | 隔离 home、profile、tarball 和安装过程文件；默认不公开提交 |
| `artifacts/m21/live-*.json` | 仅显式运行真实模型命令后生成；不使用旧 M0 报告冒充五组实测 |

库依赖与 DSH peer 依赖分开声明，CLI 自身不加入产品依赖。构建包只含 dist、bundle patch 和声明的文档，排除配置密钥、测试夹具、上游 checkout 与实验产物；尚未发布 npm 包。

## 完成边界与下一阶段

本轮目标是受控试验所需的最小可靠性，不是生产级持久化审计或任意第三方工具治理。官方完整评测、付费 F1 配对、长期状态回收、不同 OS 主体的 verifier、provider 目的端 IFC、F2、Artifact 与恢复仍未实现。

后续先做 M3a 的确定性 Artifact、固定发布计划及一次性票据；不靠降低标签恢复混合任务效用。
