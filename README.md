# dsh-turn-cost

[![featured in awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-featured-2ea44f)](https://github.com/beancookie/awesome-dsh-plugin)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的对话里查看**每轮预估费用、输出速度和会话总价**。使用 Kimi 或千问订阅时，还能看到剩余额度。

A DeepSeek Harness web plugin for per-turn and session cost estimates, token usage, output speed, cache hits and subscription quotas. Choose what to show and click a readout for details.

[安装](#安装) · [显示设置](#显示设置) · [应用内价格编辑器](#应用内价格编辑器) · [计费口径](#计费口径与边界) · [自定义费率表](#自定义费率表) · [贡献者](#contributors)

## 查看用量

**点击 AI 回复下方的读数**，查看这一轮的输入、输出、缓存、速度和请求次数。**点击输入框下方的会话读数**，查看累计费用、当前选择的模型和提供方，以及用过的其他模型。没有当前选择时，显示最近一次调用的模型和提供方。按 Esc 或点击面板外部即可关闭。

<img src="assets/screenshots/details.png" width="732" alt="左侧为第 3 轮明细，9200 token、150 tok/s。右侧为会话明细，显示累计费用与模型别名输入框。">

上图把两处明细并排展示，使用隔离 Web 环境里的合成会话数据。

- **模型名太长？** 在会话明细底部输入别名。相同模型 ID 在这个浏览器里的其他会话也会使用该别名。点击「恢复默认」可撤销。别名只影响底栏显示，计价仍用原始模型 ID。
- **用的是订阅？** Kimi 显示 7 天剩余次数和可用的加油包余额，千问 Token Plan 在每轮读数中显示 7 天剩余比例。打开历史会话时看到的是当前额度，无法据此推算某一轮的消耗。
- **有模型没配价格？** 仍然统计用量，明细列出无费率请求数。混合会话只累加有单价的部分。仅当所有步骤都有费率且合计确实为零时，「仅费用」才显示 `¥0.00`。

## 显示设置

打开 **设置 → 通用设置 → 本轮与底栏显示 · dsh-turn-cost**。两组字段可以分别勾选，默认全部开启。

<img src="assets/screenshots/settings.png" width="554" alt="设置中分为本轮显示和底栏显示两组开关，底栏提供仅费用和全部显示两个按钮。">

- **只想看总价**，点击「仅费用」。这只改变底栏，回复下方的字段保持不变。
- **想隐藏某一行**，取消这一组的全部勾选。插件会停止该组的查询。两处的额度都关闭后，插件界面就不会再请求订阅额度。
- **从旧版升级**，原有底栏选择会保留。显示偏好和别名保存在当前浏览器的本地存储中。禁用本地存储时，只在当前页面有效。读数字号跟随 DSH 的统计条。

## 输出速度

每一步从首个有效 token 开始计时，直到助手消息完成。将有有效计时和输出量的步骤合在一起，用总输出 token 数除以总解码秒数。等待首个 token 和执行工具的时间不计入。缺少有效数据时隐藏速度，极小的正值显示为 `<0.1 tok/s`。

## 应用内价格编辑器

在 **设置 → 通用设置 → 本轮与底栏显示 · dsh-turn-cost** 的下方，可以直接编辑各模型的单价，不必手写 JSON：

<img src="assets/screenshots/price-editor.png" width="554" alt="上方是内置价目，下方是两个示例模型的输入、缓存读和输出单价。">

- **内置 DeepSeek 价目只读展示**在上方（含峰谷分档说明）；下方是可编辑的自定义条目，保存在 `~/.dsh/turn-cost-rates.json`，叠加在内置价目与 `ratesPath` 费率表之上。
- **「读取当前打开的会话用过的模型」**把当前会话实际用过的模型名列成标签，点击即加入费率表；同一模型名在多个来源（provider）上使用时合并为一个标签。底栏已经向宿主查询过会话统计时，名单直接复用该结果，不再重读日志。
- **「添加峰谷模型」**的一行包含高峰与空闲两组单价，每档至少填写一项。单价单位为元 / 百万 token，留空的项目按 0 元计。
- **点击「保存费率」后生效**。有未保存的更改时按钮变绿。保存或重命名模型时保留手写的缓存写入单价（`cacheWrite`）、备注、历史价格和文件中的 `fx`、`quota`、`aliases` 等字段。删除一行会一并删除该行的手写字段。
- **同一模型在不同来源价格不同？** 分别填写 `<provider>/<model>`，例如 `a/model-X` 和 `b/model-X`。模型 ID 区分大小写，去掉首尾空格后重复的 ID 无法保存。
- **读取失败？** 编辑器会禁用保存。检查文件的 JSON 格式和单价，修复后点击「重新读取费率」。如果另一个窗口已改过费率，请重新打开设置核对新价格。

宿主在内存中保留最近查询的 16 个会话的用量摘要，重启后清空。摘要记录每步的 token 用量和模型。保存后按新单价重新计算，仍在内存中且用量未变的会话无需重读日志。历史会话仍会读取日志核对是否有更新。

## 计费口径与边界

| 项 | 口径 |
|---|---|
| 一轮 | 用户一条消息到 AI 最终回复，中间的模型与工具步骤合并 |
| 缓存读占比 | 缓存读 token ÷（缓存读 token + 未缓存输入 token） |
| 金额显示 | 大于 0 且不足半分时显示 `<¥0.01`。会话总额先汇总再四舍五入到分，可能与逐轮显示值之和略有差异 |
| 计费 | Σ 各步（未缓存输入 × 单价 + 缓存读 × 单价 + 缓存写 × 单价 + 输出 × 单价） |
| 单价 | 人民币 / 百万 token；内置 [DeepSeek 官方价目](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)，可用自定义费率表叠加 |
| 时段 | 高峰 = 北京时间**周一至周五** 9:00–12:00、14:00–18:00，且**不含中国法定节假日**；其余时段、周末与法定节假日全天均为空闲价；跨时段的一轮按每步实际时点分别取价 |
| 节假日 | 已收录国务院公布的 2026 年和 [2027 年放假安排](https://www.gov.cn/zhengce/content/202611/content_7085101.htm)。**调休上班的周末仍按空闲价**。未收录年份按星期和时段计价，工作日放假时可能高估费用 |
| 用量来源 | 本机 dsh 会话日志中 provider 上报的 usage，按（轮, 步）折叠，同一步后到的样本覆盖先到的 |
| 不计 | 脚本直连 API 产生的调用、其它机器上的会话、费率表里没有单价的模型 |

界面金额为**预估值**，实际结算以服务商账单为准。

## 安装

在应用的「插件」页点击**添加插件**，填入 `github:WFMinerva/dsh-turn-cost` 获取主分支版本，或填入 `dsh-turn-cost` 获取 npm 已发布版本。两者的功能可能有差异。

也可以使用 DSH 官方命令行。

| 地址形式 | 命令 |
|---|---|
| npm 包名 | `dsh plugin --profile <profile> add dsh-turn-cost` |
| Git 仓库 | `dsh plugin --profile <profile> add github:WFMinerva/dsh-turn-cost` |
| 本地目录 | `dsh plugin --profile <profile> add <绝对路径>` |
| tarball | `dsh plugin --profile <profile> add <绝对路径>.tgz` |

- 把 `<profile>` 换成目标 profile 名，例如桌面版为 `desktop`。
- 本地目录会被装成 `link:`（指向检出目录），改完代码重启即生效；npm 与 tarball 形式是复制安装，适合固定版本。
- **安装后需要重启该 profile 才生效**：插件成员在启动时确定（`dsh web` 重新启动，桌面应用完全退出后重新打开）。
- 卸载：`dsh plugin --profile <profile> remove dsh-turn-cost`。

## 自定义费率表

也可以手动指定一份 JSON 费率表，供自部署、代理转发或按套餐计费的模型使用。同一个模型 ID 优先采用编辑器保存的条目，其次是 `ratesPath` 指定的条目，最后是内置价目。每次采用完整条目，编辑器只改自己的文件。

1. 复制 [`rates.example.json`](./rates.example.json) 到本机任意位置，按各条的 `note` 说明填写；
2. 在目标 profile 的 `cordis.patch.yml` 里给本插件加一段配置：

   ```yaml
   - id: turn-cost
     name: dsh-turn-cost
     config:
       ratesPath: <费率表 JSON 的绝对路径>
   ```

3. 首次配置路径后，重启该 profile。以后手改文件时宿主会自动重载，界面已有的读数在下次查询时更新。

费率表字段：

- `models.<模型名>`：平价条目 `{ input, cacheRead, cacheWrite?, output }`，或峰谷条目 `{ peak: {...}, offPeak: {...} }`；单位为元 / 百万 token，未写的字段按 0 计。
- 模型名可写成 `<provider>/<model>`，用于区分同一模型在不同来源上的单价。
- 如果同一个模型多次调价，保留每档旧价和停止使用该价的时间。比如当前输入单价为 3 元，在北京时间 2027 年 1 月 1 日和 4 日零点各调价一次，可以写成下面的条目。每一步取严格晚于该步时间的最近一个 `before`，截止点当时开始用下一档。时间用 Unix 毫秒表示，数组顺序不限，截止点不能重复。

  ```json
  {
    "input": 3,
    "history": [
      { "before": 1798732800000, "input": 1 },
      { "before": 1798992000000, "input": 2 }
    ]
  }
  ```

- `aliases` 用于计价时将不同的模型名映射到同一个费率条目，和界面中设置的显示别名相互独立。
- 没有 token 单价的套餐，把四个单价都写 0 并加 `note` 说明——token 照常显示，金额恒为 0，不编造价格。
- 单个模型的价格无效时，该模型沿用下层费率。没有下层费率时仅统计用量。可正常解析的其他模型和额度开关仍然生效。编辑器遇到损坏的价格文件时会阻止覆盖，请先修复文件再重新读取。

## 隐私

- 用量和费率在宿主本地计算。内置价目随插件提供，无需联网查价。
- 启用额度显示且会话用到对应路由时，插件通过本机 Kimi Code 服务或阿里云 `bl` 命令行查询额度，使用相应工具已有的登录状态。额度查询无需发送对话正文，也无需在费率表中填写 API Key。无法取数时隐藏该项。
- 同一路由的并发读取共享结果。额度读取成功后缓存 60 秒，失败后缓存 10 秒。

## Contributors

感谢 [@luo81pix](https://github.com/luo81pix) 提出[底栏显示建议](https://github.com/WFMinerva/dsh-turn-cost/issues/6)，并贡献以下功能和测试。

- [#8](https://github.com/WFMinerva/dsh-turn-cost/pull/8) 每轮输出速度
- [#9](https://github.com/WFMinerva/dsh-turn-cost/pull/9) 字段开关、明细面板、模型别名和长会话读取优化
- [#10](https://github.com/WFMinerva/dsh-turn-cost/pull/10) 应用内价格编辑器、会话模型识别、费率热加载和底栏优化

欢迎在 [Issues](https://github.com/WFMinerva/dsh-turn-cost/issues) 提建议或反馈问题。提交截图或日志前，请先移除个人信息、会话内容和凭据。

## License

[MIT](./LICENSE)
