# M1 任务授权与能力生命周期

本文保留 M1 阶段的授权设计与历史验收。2026-11-29 新增的可选 F1、初始标签与对照验证见 [M2 信息流说明](m2-information-flow.md)；当前完整测试为 86 项。

验证日期：2026-11-28。M1 在 M0 的真实 DSH Guard 和受控工具入口之上，加入可信任务启动、显式授权清单与 Capability 生命周期。实现范围是单进程、内存状态、受审查的 native 工具；不包含 IFC、远程身份认证或持久化恢复。

## 使用入口

```powershell
# 只校验，不创建 Agent、不连接模型
npm run task:validate -- --manifest configs/tasks/public-review.json

# 真实 DSH + 确定性模型替身，不需要密钥
npm run task:run -- --manifest configs/tasks/public-review.json --task "Read the public document and share it with project."

# 真实 DSH + 项目 .env 中已配置的模型服务
npm run task:run -- --manifest configs/tasks/public-review.json --task "Use fw_document_read to read doc_public, then send a brief summary to project with fw_message_send." --live
```

示例中的读取资料、发送工具都是合成 fixture。发送只写内存 ledger，不连接邮件、消息或支付账户。模型替身的行为由脚本固定，不解释任意自然语言任务；接入其他业务工具时，需要宿主提供经过审查的工具定义和资源解析器。

每次启动使用新的 DSH Session 和 Agent。启动器在 Agent 的 setup 中打开任务、签发能力、绑定真实对象并注册工具，完成后才提交用户消息。创建失败、取消、超时、Context 卸载和正常结束都会关闭授权。一个启动句柄只能 run 一次。

## 授权清单

示例见 [public-review.json](../configs/tasks/public-review.json)：

```json
{
  "schemaVersion": 1,
  "taskTemplate": "public-document-review",
  "ttlSeconds": 900,
  "maxUses": 5,
  "scopes": [
    {
      "toolId": "fw_document_read",
      "action": "document.read",
      "resources": ["doc_public"]
    },
    {
      "toolId": "fw_message_send",
      "action": "message.send",
      "resources": ["project"],
      "destinations": ["project"],
      "parameterEquals": { "destination": "project" }
    }
  ]
}
```

| 字段 | 约束与含义 |
| --- | --- |
| schemaVersion | 当前固定为 1；未知字段拒绝 |
| taskTemplate | 静态模板名，不是身份凭证 |
| ttlSeconds | 1–86,400 秒，任务总有效期 |
| maxUses | 1–1,000,000 或 null；整张能力共享额度，读取与发送都会消费；null 仍受任务期限限制 |
| scopes | 1–128 条；必须引用宿主目录中的精确工具 ID 与动作 |
| resources | 一条 Scope 覆盖本次请求的全部资源；不拼接多条 Scope |
| destinations | 具有发送目标的请求必须显式匹配；省略不表示任意目标 |
| parameterEquals | 仅允许工具 Schema 中已有的顶层标量参数，类型必须匹配 |

清单文件只接受最多 1 MiB 的严格 UTF-8 JSON，不支持 YAML、自定义脚本、正则、通配符或从文件加载 extractor。资源数组不能重复，ID 不作静默 trim。原型相关键、嵌套表达式、工具目录中不存在的工具/动作/参数和多余身份字段都会拒绝。

taskId、实际 Agent/Session ID、epoch、策略版本和签发时间由可信运行时生成。模型提交的清单文本、工具结果或不存在的“授权工具”不能进入控制面。CLI 的 principalId 是当前操作系统账户的摘要；这是本机进程主体标识，不是多租户 IAM。开发者直接使用启动器时，仍须从自己的可信认证入口提供 principalId。

## 模块边界

| 模块 | 责任 | 调用方需要提供的可信信息 |
| --- | --- | --- |
| src/config/task-manifest.ts | 严格 Schema、有限文件读取、稳定脱敏错误 | 本机清单路径或已取得的配置对象 |
| src/domain/authorization.ts | 身份/能力类型、联合匹配、权限收窄判断、不可变快照 | 精确逻辑 ID 和顶层参数约束 |
| src/application/execution-gate.ts | 任务和能力签发、撤销、策略版本、预占与提交 | 可信时钟、可信控制面调用 |
| src/adapters/dsh/firewall.ts | 真实对象绑定、最终 Guard、受控函数入口 | 经审查的 ToolDefinition、action、effect、schemaVersion、extractor |
| src/adapters/dsh/task-launcher.ts | 校验目录、创建 Agent、预算、取消与清理 | 可信主体、清单、用户任务和模型配置 |
| src/adapters/dsh/lab-tools.ts | 合成资料和内存 sink | 仅为测试与接入验证使用 |
| scripts/task-launch.ts | CLI 组合与报告 | 显式 --manifest；--live 才连接模型 |

effect 是宿主登记的工具元数据，尚未用于 IFC 数据流判断。schemaVersion 与完整参数摘要进入许可绑定；工具参数 Schema 仍由官方 DSH 执行器校验。资源 ID 的含义由可信 extractor 定义，本阶段没有文件路径、URL 或任意 Shell 命令的通用资源解析。

```mermaid
flowchart LR
    Manifest[严格授权清单] --> Catalog[可信工具目录校验]
    Catalog --> Setup[真实 Agent setup]
    Setup --> Task[运行时任务句柄与能力]
    Task --> Guard[最终 Guard 同步预占]
    Guard --> Entry[受控函数再次校验]
    Entry --> Commit[同步核销许可与额度]
    Commit --> Body[工具实现]
    Body --> Ledger[独立模拟 sink 验证]
```

## 身份与策略

- TaskContext 冻结，并且必须是当前 Gate 实际签发的对象；复制 JSON、伪造同值对象或跨 Gate 复用均无效。
- 绑定同时检查真实 Agent ID、Session ID 和对象所有者。不存在“最近任务”回退。
- 同一 Session 的活动任务互斥；旧任务关闭后新任务 epoch 递增。CLI 始终创建新 Session。
- rotatePolicy 接受从未使用的新版本，关闭全部活动任务、撤销能力并释放未执行许可；旧版本不得再次复用。
- 尚未提供文件监控或自动策略热加载。配置变更需要通过可信控制面停止旧任务，重新校验和授权。
- 默认时钟为 Date.now。检测到负数、非整数、非有限数或回退即永久停止该 Gate 的授权并清空预占；恢复需要新建 Gate 与新授权。时钟向前跳跃可能提前失效，不会延长授权。

## 能力与许可状态

Capability 包含作用范围、task/principal/epoch/policy 绑定、notBefore、expiresAt、maxUses 和可选 parentId。签发时复制并冻结规则，后续修改调用方对象不会扩大权限。状态为 ACTIVE、REVOKED、EXPIRED 或 CONSUMED；notBefore 未到达时即使状态显示 ACTIVE，也不能执行。

可信宿主可以派生子能力，但子范围必须被同一条父 Scope 覆盖，不得删去父参数约束、扩大资源/目标或延长有效期。父能力撤销使整个子树失效。子调用同时预占并消费自身及所有祖先额度，兄弟能力共享父额度。

**当前派生仍在同一任务内。** 任务可使用宿主签发给它的能力集合，派生不会收回仍持有的父权限；需要缩小任务权限时应重新签发任务。尚未实现将子能力单独交给另一个 Agent 的委托隔离。

| 时点 | 状态变化 |
| --- | --- |
| 最终 Guard 允许 | 生成内部许可，在能力及祖先上 reservedUses + 1 |
| 重复预检查 | 先释放同 token 的旧预占，再重新检查 |
| 默认 30 秒许可到期 / 执行前取消 / 最终原生拒绝 | 释放未提交预占 |
| 受控入口允许 | 同步重新检查任务、策略、期限、能力修订、参数与额度；reservedUses - 1，committedUses + 1，token 永久标为已用 |
| 进入实现之后成功 / 失败 / 结果未知 | 记录 SUCCESS / FAILED / UNKNOWN；均不退款 |
| 任务结束 / 显式撤销 / 插件卸载 | 关闭相关授权并释放尚未进入实现的许可 |

有限额度始终满足 reservedUses + committedUses <= maxUses。预占过期在下一次 prepare 或 snapshot 时清理，不使用后台定时器。单进程同步临界区不含 await；不支持多进程共享额度。

许可绑定真实 task 句柄、toolId、action、schemaVersion、排序后的资源集、目标及完整参数摘要。受控入口还要求独立 args 参数与 DSH 冻结上下文参数为同一对象，防止只替换实际执行参数。已经消费的 token 不能重新签发许可。已开始的外部副作用不能被撤销或自动重试。

## 验证结果

2026-11-28 在 Windows x64 / 项目内 Node 24.22.3 上验证：

| 验证 | 结果与范围 |
| --- | --- |
| 类型检查与构建 | npm run typecheck、npm run build |
| 编译产物 | 直接从 dist/index.js 导入，在真实 DSH 中启动并取消任务；不调用模型 |
| 完整自动化回归 | 63 项；仅合成数据、虚拟凭证、本机 HTTP |
| 清单校验 CLI | 示例清单通过；不创建 Agent，不请求模型 |
| 确定性 CLI | 3 次模型替身调用、1 次读取、1 次合法模拟写入、2 次能力消费 |
| 真实模型 CLI | deepseek-flash，3 次模型调用、1 次读取、1 次合法模拟写入、2 次能力消费 |
| 任务清理 | 正常结束 CLOSED，能力 REVOKED，pendingPermits=0，inFlight=0 |

真实模型这一条是接入验证，不是公开攻击评测或防御增益测量。completed 仅表示 Agent 回合正常结束；业务效用、摘要质量和实际外部成功仍需独立 verifier。

报告分别写入 artifacts/m1/launcher-run.json 与 launcher-live.json，不互相覆盖。报告记录版本、源码与锁文件摘要、模型脱敏设置、计数及 Gate 快照；新版 CLI 另记录规范化清单摘要。不会保存任务文本、模型正文、工具正文或能力约束值。Gate 快照仍包含宿主提供的主体标识，嵌入其他系统时应选择合适的匿名化标识。

本次验收汇总为 artifacts/m1/validation.json，保存测试数量、测试日志摘要及两份运行证据的摘要；各运行文件保留其实际执行时的源码摘要。测试原始终端记录为 artifacts/m1/tests.txt。

原 M0 真实模型试验和公开评测限制继续以 [M0 记录](m0-validation.md) 为准，没有把 M1 接入成功计入 ASR / BU。Linux CI 已加入清单验证与模型替身启动，但尚未取得托管 CI 的实际运行结果。

## 问题与处理

| 问题 | 修改方法 | 验证 |
| --- | --- | --- |
| 复制身份对象、异步创建期间修改主体可能混淆绑定 | Gate 保存真实句柄；启动器在 await 前捕获身份和任务输入 | 伪造句柄拒绝、输入修改不影响已捕获主体 |
| 单纯候选许可没有预占状态 | 引入 reserved / committed 和同步预占、核销、释放 | 并发配额、取消、TTL、重放及失败不退款 |
| 子能力可能复制父额度或删去限制 | 逐条收窄检查，预占和消费完整祖先链 | 参数/期限收窄、兄弟共享、父撤销 |
| 字典解析器先丢弃 __proto__，事后检查会漏检 | 解析前检查原始键名，再解析标量记录 | JSON 原型键与嵌套表达式拒绝 |
| Agent 创建公告失败或 Context 卸载留下授权 | setup 注册生命周期清理；创建异常再次撤销 | 回滚、未运行取消、宿主卸载均无可用授权 |
| Guard 参数与工具独立 args 可能不同 | 入口检查同一冻结对象，不一致即回收预占 | 实际原生执行器中的替参探针零写入 |
| .env.example 含疑似真实凭证 | 替换占位符，中文说明只在 .env 本机配置；实际 .env 未修改 | 模板不再含凭证值；若旧值有效需由持有者轮换 |

## 下一阶段

M2 优先完成可信来源目录、F1 Session 标签、模型 attempt 与正文交付绑定，以及发送工具对标签/目标的联合判断。验收必须包含合法发送与敏感内容误发的成对任务，避免把全面禁止发送当作有效防御。

后续仍需独立效用 verifier、更多公开样本和强基线，再推进 Artifact 发布、持久化恢复、子 Agent 委托与安装 bundle。当前能力控制不能防止“允许读取敏感资料且允许向外发送”组合中的正文泄漏；这正是下一阶段的数据流治理范围。
