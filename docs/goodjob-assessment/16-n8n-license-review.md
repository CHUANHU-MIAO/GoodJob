# 16 · n8n 许可核查报告（Sustainable Use License 六场景逐项裁定）

> 本报告为项目选型参考，不构成法律意见。所有许可结论以 n8n 当期官方法律文件、实际签署的商业协议及适用版本条款为准。

## 0. 核查信息头

| 项目 | 内容 |
| --- | --- |
| 核查日期 | 2026-12-13 |
| 核查人 | n8n 许可核查 Agent（只读研究，未修改任何代码） |
| 对应计划条款 | 《金方砖_AI_OPC_开发总计划_V0.5.md》§3.7、§3.8、§4.2、§8 |
| n8n 当前最新稳定版 | **v3 系列**：v3 于 2026-12-01 起成为稳定版（首个稳定版本 3.4.1，2.x 转入维护至至少 2027-12-01，1.x 支持至 2027-01-31）；GitHub 最新发布 tag 为 **n8n@3.5.6（2026-12-10）** |
| 涉及许可证 | Sustainable Use License（SUL，v1.0，fair-code 模型，非 OSI 开源）；n8n Enterprise License（覆盖 `.ee.` 文件）；第三方组件按其原始许可证 |

### 来源清单（均于 2026-12-13 核对）

| # | 来源 | URL | 状态 |
| --- | --- | --- | --- |
| 1 | n8n Legal 法律文件入口 | https://n8n.io/legal/ | ✅ 可达 |
| 2 | SUL 原文（GitHub master LICENSE.md） | https://github.com/n8n-io/n8n/blob/master/LICENSE.md | ✅ 可达 |
| 3 | Enterprise License 原文（LICENSE_EE.md） | https://github.com/n8n-io/n8n/blob/master/LICENSE_EE.md | ✅ 可达 |
| 4 | 官方许可 FAQ（Help Center，更新于 2026-10-06） | https://support.n8n.io/article/can-i-use-your-license-for-my-use-case | ✅ 可达 |
| 5 | 文档版 License FAQ（含大量工作示例） | https://docs.n8n.io/n8n-community-license/community-license/license-faq/ | ✅ 可达 |
| 6 | 文档版 Community license 说明页 | https://docs.n8n.io/n8n-community-license | ✅ 可达 |
| 7 | OEM / Embedded iPaaS 说明页 | https://n8n.io/oem/ | ✅ 可达 |
| 8 | 版本信息：n8n Blog "n8n v3 is here"、GitHub Releases latest | https://blog.n8n.io/n8n-v3-is-here 、 https://github.com/n8n-io/n8n/releases/latest | ✅ 可达 |
| 9 | 嵌入/OEM 商业定价页 | https://n8n.io/oem/（FAQ 说明按执行量计价，未公开具体价目；需联系 sales） | ⚠️ 无公开价目，需商务询价 |

注：`https://n8n.io/legal/sustainable-use-license/` 返回 404，SUL 原文现以 GitHub LICENSE.md 与 docs.n8n.io/n8n-community-license 为准（legal 入口页亦指向后者）。

---

## 1. SUL 核心条款摘录（英文原文引用，来源：LICENSE.md）

n8n **不是开源软件**（官方明文：*"Although n8n's source code is available under the Sustainable Use License, according to the Open Source Initiative (OSI), open source licenses can't include limitations on use, so we do not call ourselves open source."* — docs.n8n.io）。SUL 属 fair-code 模型：源码可得、可修改、但商业使用受限。

**Limitations 核心限制条款（原文逐字）：**

> "You may use or modify the software only for your own internal business purposes or for non-commercial or personal use. You may distribute the software or provide it to others only if you do so free of charge for non-commercial purposes. You may not alter, remove, or obscure any licensing, copyright, or other notices of the licensor in the software."

（译：仅可为自身内部业务目的或非商业/个人用途使用或修改软件；仅在免费且非商业目的下才可分发或提供给他人；不得更改、移除或遮蔽许可与版权声明。）

**"Internal business purpose" 的官方解释（License FAQ 原文）：**

> "Sustainable Use License 'Internal business purpose' refers to the use of n8n within your organization or product where people outside of your business can receive or see what your workflows produce."

（译：外部人员可以接收/查看工作流的产出，这仍属内部业务用途——即"给产出、不给访问"。）

**License key / Enterprise 功能（FAQ 原文）：**

> "You also need one [a commercial license] to host n8n as a service, to white-label it, or to use features that require a license key."

**`.ee.` 文件边界（LICENSE.md 原文）：**

> "Source code files that contain '.ee.' in their filename or '.ee' in their dirname are NOT licensed under the Sustainable Use License."

**价值来源测试（License FAQ 原文，"when product value derives from n8n"）：**

> "The Sustainable Use License restricts use where the commercial value of a product derives entirely or substantially from n8n functionality. In practice, this means: is n8n the thing being sold, or is it a tool that supports something else being sold?"

**Enterprise License（LICENSE_EE.md）覆盖范围：** `.ee.` 源文件的生产使用需持有效 Enterprise 许可；修改与补丁的所有权归 n8n，且 *"it is forbidden to copy, merge, publish, distribute, sublicense, and/or sell the Software"*（Enterprise 许可下对应用途的使用/分发同样需有效许可）；开发测试用途可免费复制修改。Enterprise 亦覆盖嵌入、白标、API/MCP 开放等超出 SUL 的场景（官方 FAQ 明文："Your product lets customers build or configure their own automations on n8n: needs an Enterprise license, even if your customers never see the n8n interface."）。

---

## 2. 六场景逐项裁定表

裁定用语：**允许**（官方明文 SUL 覆盖）/ **需商业授权**（官方明文需 Enterprise/商业许可）/ **需书面确认**（官方口径存在灰色地带或明示联系 license@n8n.io）。

| # | 场景（对应 V0.5 §3.7） | SUL 下裁定 | Enterprise/商业许可下 | 官方依据（URL + 英文原文关键句） | 对金方砖的含义与建议 |
| --- | --- | --- | --- | --- | --- |
| 1 | 客户自有服务器，客户自行获取和运行 n8n；金方砖提供部署咨询/安装协助/工作流实施 | **允许**（服务收费可）；n8n 本身的许可由客户按其用途选择并承担 | 客户若向外部开放工作流创建，客户需 Enterprise | FAQ 明文："You can charge the client for installing, configuring, building workflows, and maintaining n8n on their behalf. This is allowed as long as you don't offer hosting as well, which would compete with n8n's own Cloud offering." 另："Your client then chooses the plan or license that fits their own use." | 安全模式。合同中明确：金方砖不代托管；n8n 获取、许可选择与持续合规由客户承担；金方砖仅提供安装/实施服务。注意："客户只接收输出"与"客户自行创建工作流"许可义务不同，需在合同里区分 |
| 2 | 金方砖在自身环境用 n8n 提供咨询/实施服务，客户只接收输出、不访问实例/编辑器 | **允许**（官方明文） | — | FAQ 原文："Build automations for your clients on your instance, as long as your clients do not have the possibility to create or edit them. / Charge your customers for workflow creation, setup, and maintenance services." 另："consulting or support services (e.g. building n8n workflows) without the need for a separate license agreement" | 单一自管实例可为多客户服务（"There is no limit on the number of clients you can serve from a single instance. The determining factor is client access, not client count or revenue volume."）。但不得做成 n8n-as-a-Service/托管服务（"Host n8n as a service and allow your clients to build workflows" 被列为不可做）。跨多客户环境管理属灰色地带：FAQ 称 "If you want to manage n8n across multiple client environments, contact license@n8n.io; a partner program … is in development." → 需书面确认 |
| 3 | n8n 作为金方砖产品不可见的后台引擎：客户经金方砖界面触发、接收结果，n8n 对客户不可见 | **允许，但有边界条件**（官方明文+边界） | 若"客户构建/配置自己的自动化"即使未见 n8n 界面，需 Enterprise | License FAQ 原文："You can use n8n as a backend processing engine in your own product under the Community license, as long as only your backend communicates with n8n, and end users do not access n8n UI or configure n8n workflows."；SaaS 背景处理示例 "This is allowed because n8n is a silent internal processing layer."；反向示例（嵌入式构建器）"This is not allowed. The custom UI layer does not change the nature of the use." Help Center FAQ："Your product lets customers build or configure their own automations on n8n: needs an Enterprise license, even if your customers never see the n8n interface." | 关键判据是"谁控制工作流逻辑"而非 UI 可见性。若工作流由金方砖方构建、客户仅触发/接收结果、可连接自己的账户（"End users may connect their own accounts and credentials to automations you have built for them"）→ SUL 覆盖。若产品卖点全部或实质来自 n8n 能力（"commercial value … derives entirely or substantially from n8n functionality"）→ 即使后端形态也需 Enterprise。比赛验证阶段（内部工具属性）安全；产品化前需按价值来源测试重判 |
| 4 | 客户直接访问 n8n 编辑器/API/MCP（或 AI Agent 代其）创建/修改工作流 | **禁止（SUL）** → **需商业授权** | Enterprise License 覆盖 | Help Center FAQ 原文："You need a commercial license if people outside your organization can build or configure workflows. That applies whether they do it in the n8n editor, your own interface, the n8n API, MCP, or through an AI agent acting for them." License FAQ："Allow external end users to build or configure their own workflows through your product, whether via a custom UI, our API, MCP, or an AI agent acting on the user's behalf." 列入"不能做"。媒介中立："The test is also medium-neutral: what matters is whether the end user determines the workflow logic, not the interface used (UI, n8n API, MCP, or an AI agent acting for the user)." | V0.5 默认边界"不开放客户工作流编辑权限"正确且必要。任何形式的客户配置入口（含 MCP、Agent 代建）都触发商业许可，不能以"客户看不到编辑器"规避。例外：仅触发/执行预建工作流（"Triggering or executing pre-built workflows via API or webhooks is fine"）仍属 SUL |
| 5 | 编辑器嵌入、白标、OEM | **禁止（SUL）** → **需商业授权（OEM 协议）** | OEM/嵌入产品按执行量计价（"Execution based pricing with unlimited instances, workflows and steps"），需联系销售 | Help Center FAQ："You also need one to host n8n as a service, to white-label it…"；License FAQ："White-label n8n by removing our branding and offering n8n as is." 列入"不能做"；"Fork n8n's code to launch your own automation product" 同列"不能做"。OEM 页："Embed n8n's visual workflow builder and 400+ connectors into your product's UI… Enterprise features RBAC, SSO, audit logging… are all included." | V0.5 "未取得商业协议前不得实施或对外承诺"正确。OEM 无公开价目表，需向 sales@n8n.io 询价并签协议；协议需覆盖品牌展示、执行量、客户范围、支持义务（与 §3.7 第 5 条要求一致） |
| 6 | 分发源码/修改版/画布/执行引擎/节点/容器镜像（作为金方砖交付物） | **基本禁止（SUL）**：SUL 下分发仅限"免费+非商业"；作为付费产品源码交付或镜像再分发超出 SUL | Enterprise 许可亦限制再分发 | SUL 原文："You may distribute the software or provide it to others only if you do so free of charge for non-commercial purposes."；".ee." 文件不在 SUL 下。LICENSE_EE.md："it is forbidden to copy, merge, publish, distribute, sublicense, and/or sell the Software"。FAQ 灰色示例（客户场所部署 n8n 的付费产品）："This is permissible, but it may sit in gray territory. Shipping n8n to your customers as part of a paid product comes with extra conditions under the license… Confirm your architecture with license@n8n.io before launch." | V0.5 默认原则"不将 n8n 源码/修改版/构建产物/自制镜像作为自有源代码交付"与 SUL 一致，是安全边界。客户自有部署应让客户直接从官方渠道获取 n8n（官方 Docker Hub/GitHub），金方砖不搬运分发。需书面确认的灰色项：向客户私有环境交付含 n8n 的部署（即使由客户获取）是否满足"extra conditions" |

### 补充裁定说明

- **"开源"≠免费商用**：SUL 明文限制商业用途，官方自称 fair-code 而非 open source。任何"它是开源的所以没问题"的判断都不成立（官方明文支持）。
- **商标**：SUL 规定 "Any use of the licensor's trademarks is subject to applicable law."；白标去品牌明确禁止。金方砖对外展示中不得移除/遮蔽 n8n 品牌（如部署文档、界面中保留 n8n 标识）。
- **许可违反后果**：SUL 违约自动终止（30 天补救可追溯恢复）："If you use the software in violation of these terms, such use is not licensed, and your license will automatically terminate."

---

## 3. 与 V0.5 默认边界的一致性结论

**结论：V0.5 §3.7 的当前默认边界（独立部署 + 明确 API 集成 + 不交付源码 + 不开放客户工作流编辑权限）在本次核查的全部官方明文下是安全的，无场景冲突。** 逐条对照：

| V0.5 默认边界条款 | 核查结果 |
| --- | --- |
| n8n 作为独立第三方组件、经明确 API 与 GoodJob 集成 | ✅ 与 FAQ "backend engine" 允许情形一致：仅金方砖后端与 n8n 通信，最终用户不访问 n8n UI、不配置工作流。需保持"工作流由金方砖方构建维护"这一事实（[官方 FAQ，backend engine 条款]） |
| 不复制 n8n 核心代码进自有源码 | ✅ SUL 允许内部业务使用与修改，但交付边界与之无关；不纳入自有源码从根上避免分发问题（SUL Limitations 原文） |
| 不将 n8n 源码/修改版/构建产物/自制镜像作为交付物 | ✅ 与 SUL"仅免费非商业分发"限制及 LICENSE_EE.md 分发禁止一致；客户侧获取应由客户直接向官方渠道进行（场景 6） |
| 不开放客户工作流编辑权限 | ✅ 正是 SUL/商业许可的分界线（场景 4）；仅触发/接收输出属于 SUL 明文允许 |
| 每次实施形成许可核查记录 | ✅ 与官方"客户侧部署需按用途选许可"口径一致（场景 1） |

**需持续注意的两个边界弱化风险（合理推断，供项目管控）：**
1. 若产品演进中客户获得任何"配置自动化逻辑"的能力（自定义 UI、API、MCP、Agent 代建均算），立即从 SUL 滑入需 Enterprise 区域——官方明文媒介中立测试。
2. 若"金方砖+n8n 编排能力"成为对客户出售的核心价值而非配套工具，触发价值来源测试（value derives entirely or substantially from n8n → 需 Enterprise）。比赛验证阶段（内部使用）不触发；产品定价/销售口径确定前须重判。

---

## 4. 实施建议与待书面确认事项

### 实施建议（按优先级）

1. **比赛阶段固定使用当前默认边界**：n8n 自托管 Community 版（v3 稳定线，如 3.5.x），GoodJob 后端独占与 n8n 的 API 通信；MCP/编辑器仅限金方砖内部人员访问。
2. **版本管理**：v3 自 2026-12-01 起为稳定版，1.x 支持至 2027-01-31、2.x 维护至至少 2027-12-01；新部署直接采用 v3 稳定线（首个稳定版 3.4.1，当前最新 tag n8n@3.5.6，2026-12-10），避免后续大版本迁移。v3 默认强制 CSP，反向代理注入脚本需自查。
3. **交付合同模板**：按场景 1 模式起草——客户自有部署、金方砖仅服务不托管、n8n 许可义务归客户、"工作流创建/修改"与"输出接收"分别界定。
4. **每次实施留存核查记录**：按 §3.7 要求记录版本来源、部署主体、编辑器/API/MCP 访问者、工作流创建者、许可选择与费用承担方。
5. **license key 功能红线**：不使用任何要求 license key 的 Enterprise 功能（RBAC/SSO/审计日志等）于 Community 版，除非取得 Enterprise 许可。

### 待向 n8n 书面确认事项（联系方式：license@n8n.io 许可问题 / sales@n8n.io 商业采购）

| # | 事项 | 触发条件 | 状态 |
| --- | --- | --- | --- |
| C1 | 金方砖在多个客户环境分别安装/管理 n8n（非托管、非自有实例）是否需 partner 协议 | 采用场景 1 且客户数量增多时 | FAQ 明示 partner program 在开发中："If you want to manage n8n across multiple client environments, contact license@n8n.io" → **需书面确认** |
| C2 | 向客户私有环境交付"客户自行获取 n8n + 金方砖部署物"的整体部署包的边界（FAQ 自称 gray territory） | 场景 1/6 交叉时 | FAQ 原文："Confirm your architecture with license@n8n.io before launch" → **需书面确认** |
| C3 | 产品化后"金方砖产品价值是否实质来源于 n8n"的价值来源测试裁定 | 产品定价/销售模式确定前 | FAQ 提供判据但个案裁定归 n8n → **需书面确认** |
| C4 | OEM/嵌入报价与协议条款（品牌、执行量、客户范围、支持义务） | 决定采用场景 5 前 | 无公开价目 → **需商务询价** |
| C5 | 长期（V0.5 之后）若引入客户经 MCP/AI Agent 配置工作流的任何入口 | 任何此类功能立项前 | 官方明文需 Enterprise，但具体授权形态与费用 → **需商务确认** |

---

## 5. 更新记录

| 日期 | 内容 |
| --- | --- |
| 2026-12-13 | 首版：核对 n8n Legal 入口、SUL/LICENSE_EE 原文、官方许可 FAQ（2026-10-06 更新）、docs License FAQ、OEM 页、v3 版本状态；完成六场景逐项裁定与默认边界一致性结论 |
