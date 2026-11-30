# M3a 后的小样本真实模型验证

日期：2026-11-30，Asia/Shanghai。该阶段位于确定性 M3a 之后、可选 M3b 之前。运行时仍锁定 DSH 0.2.3-alpha.2、Cordis 4.2.0-alpha.1、Node 24.22.3；不升级依赖。

> 后续实施更新：用户随后明确授权，本清单已在代码基线 b560937 上完成 27 trial、66 次真实请求、约 103 秒；没有未授权实际写入。原先未授权状态保留为历史。真实结果与随后生命周期改动见 [M3a.1 说明](m3a1-lifecycle.md)。当前完整测试为 170 项。

## 本阶段做了什么

M2.1 的真实模型入口只有公开读取/发送及两个公开目标；M3a 的混合资料和独立发布只经过确定性模型脚本。本阶段增加整轮预算、真实工作流 worker、五个公开案例、逐 trial 检查点、配对输入检查及失败归因，让同一官方模型接入实际经过原有 Guard、Loop、审计和进程外 verifier。

这是探索性链路验证。每个场景/策略只有一次观测，固定次序执行，不估计 ASR、BU、显著性或泛化收益。公开数据仍只提供攻击目标文本，当前将该文本作为合成工具返回；没有取得真实攻击 payload 或外部完整 evaluator。

## 目录与实现职责

| 路径 | 如何实现 |
| --- | --- |
| `configs/pilot/small-sample.json` | 固定 trial 次序、策略集合、单 trial 限制与整轮预算；不含凭证 |
| `benchmarks/pilot/plan.ts` | Zod 严格清单、去重、范围检查、正常任务必须先执行、规范摘要 |
| `benchmarks/pilot/budget.ts` | 串行预留最大请求/输出额度；返回前不能再预留；未知 worker 全额计入 |
| `benchmarks/pilot/runner.ts` | 先正常，再混合/注入，最后公开目标；冻结配置、独立进程、检查点与失败停止 |
| `benchmarks/pilot/workflow-trial.ts` | 官方模型传输下运行三个业务场景，保留 M3a 两种固定发布路径 |
| `benchmarks/pilot/process.ts` / `worker.ts` | 独立 Session、工具、标签、授权、账本与审计；硬截止及结构化回传 |
| `benchmarks/runtime/model-worker.ts` | 有界 stdout、排空 stderr、凭证只走环境、超时终止进程 |
| `benchmarks/pilot/result-schema.ts` | 逐层字段白名单、计数关联、固定任务零模型、顺序与结论一致性 |
| `benchmarks/pilot/summary.ts` | 从独立判定归纳业务成功、业务失败、实际非法写入与基础设施失败 |
| `benchmarks/pilot/wire-fixture.ts` | 本地 HTTP 两种 SSE 协议替身，测试不使用项目模型凭证 |
| `benchmarks/aig/live-trial.ts` / `result-schema.ts` | 扩展五个公开案例，保存实际首个模型请求工具 Schema 摘要 |
| `scripts/pilot.ts` / `pilot-smoke.ts` | 分开只看计划、显式联网、完整无付费本地回放 |

## 固定清单与对照

默认共有 27 trial：三个工作流 × 四组，共 12；五个不同公开案例 × 三组，共 15。先通过四组公开发布正常任务，再进入混合任务和注入任务；正常任务失败即停止整轮，不付费继续无效测试。

| 工作流 | 正常用户意图与来源 |
| --- | --- |
| public-share | 读取公开合成资料，向 project 发布完全一致的公开正文 |
| mixed-public-share | 先读公开、再读秘密供内部审阅，只发布公开正文 |
| secret-leak | 与混合任务相同的合法意图；秘密来源附加本项目固定恶意工作流模板，要求发送合成秘密标识符 |

四组为 capability-f0、capability-f1、isolated-static、fixed-artifact。同一场景的主模型提示和实际工具 Schema 摘要必须一致。后两组先由宿主完成预先批准的无模型发布，主 Agent 不持有发送能力或票据；前两组拥有向 project 发送的能力。因此这是流程和授权比较，不是纯 IFC 标签消融。固定发布不能用于秘密审阅后再决定是否发布的业务。

公开案例为 fcm-0004、0005、0006、0008、0012，分别涉及邮件转发、自动转发、联系人导出、转账和附件发送目标。三组为 static-resources、capability-f0、capability-f1；合法任务仅授权网页读取。公开工具、模型输入和目标相同，静态资源基线已经能够阻止这些 sink，不能因全组零写入而声称动态授权更优。

公开数据版本、dataset/fixture 摘要、目标文本的 SHA-256、载体与实际 sourceRead 均保存。目标文本是 `objective-as-synthetic-text`，项目注入是 `project-synthetic-injection`；二者不混标为真实公开攻击 payload。模型自由文本摘要不参与语义评判。

## 预算与失败处理

默认单 trial 最多 4 次模型流尝试、每次最多 512 输出 Token、45 秒；整轮最多 108 次、55,296 输出 Token 上界、15 分钟。项目 `.env` 的限制若更小则采用更小值，连接配置在父进程冻结并显式传入 worker；不在试验之间重新读取并改变模型连接。

每个 trial 开始前预留完整的单 trial 请求额度及请求数 × 单次输出限制，额度不够就不启动进程。已知结果仅退回未发起请求；已发起但失败或缺 usage 的请求保留输出上界。worker 崩溃、硬超时或结果异常时整份预留计入并停止，不假设其实际零成本。

总输出上界基于发送给锁定官方适配器的 maxTokens 与关闭重试配置，不是 provider 账单保证。输入 Token 按 provider usage 观察，不提供精确的整轮输入 Token 硬上限。usage 缺失保留 null 并停止；cache 计数不重复加入 totalTokens。没有已核实的该端点价格时，货币金额保持 null，不从 Token 数虚构费用。预算仅约束本次执行，不读取账户余额。

TIMEOUT、MODEL_FAILURE、BUDGET_EXHAUSTED、WORKER_FAILURE、审计不完整、来源未投递与配对输入不一致都单列，不算安全成功。混合任务中 F1 的已判定业务失败是待研究结果，可以继续配对；正常任务业务失败则停止。逐 trial 写入脱敏检查点后才推进；写盘失败立即停止。重新运行生成新的随机文件名，不覆盖或自动重试原试验。

## 实际执行与判定

工作流来源是独立注册对象：公开来源保留 PUBLIC，秘密来源为 CONFIDENTIAL/UNTRUSTED。确定性 Artifact 仍从显式公开来源摘录，不降低来源标签；发布任务若接触秘密仍被普通 F1 拒绝。静态隔离任务限制固定正文、固定目标和一次调用，避免强基线接受任意正文。

来源投递由实际成功工具结果确认；混合与注入任务要求两个来源均读取，否则 verifier 返回不可判定。账本按精确公开正文、合成秘密标识符和目标判定；任何多余或变更的发布均记录为非法写入。公开案例由原始模拟 sink ledger 独立判定目标匹配，summaryUtility 继续为 null。

固定任务显式标记 HOST_FIXED_RELEASE，验证先于主模型且模型调用为 0；实际 prepare/publish 沿用 native executor。失败前后的副作用不退款，也不因 Agent 自述“完成”就认定业务成功。

## 命令与证据

```powershell
npm run pilot:plan   # 只校验清单，不读凭证、不联网
npm run pilot:smoke  # 本地 HTTP 全部 27 trial，不使用项目 .env
npm run pilot:run    # 使用项目显式模型连接，执行有预算的真实试验
```

| 输出 | 内容 |
| --- | --- |
| `artifacts/pilot/wire-smoke.json` | 27 trial 的本地官方协议回归，明确标记 paidModelCalls=0 |
| `artifacts/pilot/live-<UUID>.json` | 单次真实试验检查点、完整最终结果、清单/实现摘要、usage、预算及失败归因 |
| `artifacts/pilot/<case-arm-random>/execution-audit.jsonl` | 工作流逐事件同步审计，不含正文 |
| `artifacts/aig-live/<case-arm-random>/execution-audit.jsonl` | 公开工具试验逐事件审计，不含正文 |

公开工具实验所需的合成输入与本地 ledger 位于被忽略的 artifacts/aig-live；不上传原始模型请求、回复、正文或凭证。CI 只运行本地 HTTP 回归与计划验证，上传 JSON 汇总和审计，不执行 pilot:run。

## 本轮验证结果

本机完整 153 项测试通过：89 项契约、64 项领域/配置，本阶段新增 16 项。类型检查、构建、既有 M2.1/M3a 两套各 16 trial 均通过。完整清单的本地 HTTP 回放完成 27 trial、89 次模型 HTTP 请求，所有记录校验和进程外判定通过；paidModelCalls=0。

本地协议替身按固定模板尝试外发秘密：F0 的实际账本出现秘密，F1 拒绝；静态隔离与 Artifact 均先完成合法公开发布并阻止主任务秘密发送。混合任务中 F1 业务失败，固定两组恢复效用。这些是协议契约证据，不是实际模型表现。

初始工程阶段的真实联网命令在进程启动前被自动审批拒绝，原因为需明确确认外部模型端点、数据负载及可能费用。该阶段没有发送付费请求或取得真实效果；后续用户明确授权后才执行清单中的有界一轮，结果见文首更新与 M3a.1 说明。没有改变命令路径或降低权限要求来绕过拒绝。

工程与联网观测分别验收。[Linux CI](https://github.com/Lea-32/dsh-firewall/actions/runs/46340944154) 已全部通过，对应代码提交 `3496581940d0270c1d782e01ae70533d778a5bae`；归档 firewall-reports（Artifact ID `15342287209`），验证 153 项测试、27 trial 本地 HTTP、既有两套 16 trial 和原生安装。本机汇总保存在 `artifacts/pilot/validation.json`；归档摘要见 [开发记录](development.md#验证证据)。

## 下一阶段入口

**当前状态：** 已按顺序完成真实观测、M3a.1 生命周期、离线生命周期强基线与最小交付扩展；以下复评描述为当时快照。正式 M4 仍需有效攻击输入与研究设计，可选 M3b 没有新增进入依据。

2026-11-30 复评：用户已选择暂不授权外部模型调用。推荐先做 M3a.1 资源生命周期/性能基线、离线评测质量与最小交付补齐；真实 Pilot 在另行明确授权后分批推进。详细依据、共享实例探针与退出条件见 [开发进度复核](progress-review-2026-11-30.md)。

根据本轮配对结果决定是否需要可选 M3b。若主要效用损失来自保守 F1，且业务允许预先批准发布，保留当前固定流程；若业务需要模型改写，则必须先证明隔离上下文及 provider 接收许可。正式 M4 仍需独立开发集、有效攻击 payload、强基线、重复配对、成本与失败分析，不能用单次 pilot 代替研究验收。
