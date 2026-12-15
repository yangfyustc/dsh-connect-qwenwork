# Changelog

## 0.4.5 (本地修复，尚未进上游 fork)

- **图片终于能被模型"看到"**：0.4.2–0.4.4 让图片走到了 shim，但 shim 把 pi-ai 的 `image_url` content part 原样塞进上游 `messages`，而 QwenWork 网关对这种请求回 `{"code":"400","message":"Error in upstream response"}`（外层 HTTP 200，于是报成 `upstream_error`）。对真网关逐项验证：图片只认 `chat_context.imageUrls`（data URL 数组），`messages` 必须是纯文本；两者放在 `messages` 里或 `imageUrls` 为 `null` 都不出图。
- `buildRequest` 现在把**最后一条 user 消息**里的图片抽到 `chat_context.imageUrls`，并从所有 `messages` 中去掉图片块；更早轮次里的图片换成 `[图片]` 文本占位，保留那轮的文字。无图时 `imageUrls` 仍是 `null`，与之前完全一致。
- 实测（真实账号、真实签名、真实网关）：纯文本轮次正常；带 1×1 PNG 的图片轮次回答 `1×1px`，64×64 纯红图回答 `红色`，对照组（`imageUrls: null`）答不出。
- `scripts/smoke.mjs` 断言改为新契约：`chat_context.imageUrls` 恰好一个 data URL、`messages` 里 0 个图片块、`is_vl` 仍为 true；`test/plugin.test.mjs` 增加两条（图片只走 imageUrls + 旧图占位、纯文本轮次 `imageUrls` 为 null），测试 86 → 88。

## 0.4.4

- **修掉 `Image request maxImageBytes must be a positive integer.`**：0.4.3 把两个预算写成了配置字段名（`requestImageMaxBytes`），但 `PiAiAdapter` 读的是**已解析**的 profile 字段：单图上限是 `maxImageBytes`，有效上限还要和 `maxRequestImageBytes / requestImageBudgetCount` 的等分值取小。手工拼的 profile 不走配置解析，`maxRequestImageBytes` 和 `requestImageBudgetCount` 都没有，等分值算成 `NaN`，`maxImageBytes` 跟着变 `NaN`，附件存储直接拒。
- 现在 profile 补齐解析后的字段，取值对齐 llm-pi-ai 的默认：`maxRequestImageBytes` 20 MiB、`requestImageBudgetCount` 20、`maxRequestImages` 50、`imageOffloadCountQuantum` 10、`requestImagePixelBudget` 2048×2048、`maxImageBytes` 1 MiB。实测 `imageRequestTarget` 返回 `{"width":10,"height":10,"maxImageBytes":786432,"imageTargetBytes":786432}`，三个字段都是正整数。

## 0.4.3

- **图片轮次的第二处缺口**：profile 里少了 `requestImagePixelBudget` / `requestImageMaxBytes`。pi-ai 用这两个预算算每张图的请求版本（`width` / `height` / `maxBytes`），上游附件存储要求三者都是正整数；手工拼出来的 profile 不走 pi-ai 的配置 schema，拿不到 schema 的默认值，于是预算是 `undefined`、`width` 变成 `NaN`，每一轮带图请求都在存储层失败：`Image request width must be a positive integer.`。
- 现在这两个值取 pi-ai schema 的默认（2048×2048 像素、单图 1 MiB），图片准备方式与 DSH 内置路由完全一致：大图按比例缩到像素预算内，小图不放大。
- `scripts/smoke.mjs` 的附件存储替身改成和真实存储一样校验 target：任何一项不是正整数就抛同样的错误。之前那个「照单全收」的替身正是漏掉这个缺口的原因；现在图片轮次会断言 target 的宽高与 `maxBytes` 都为正，并且大图会落到像素预算内。

## 0.4.2

- **修掉图片输入**：适配层一直没有接过 DSH 的附件存储（`resolveAttachments` / `resolveImageAccess`），所以只要一轮请求里有图片，pi-ai 在拼请求之前就抛 `pi-ai image input requires the durable attachment service`。模型设置里的「图片」开关只打开了准入（`input` 与上游 `is_vl`），图片本身发不出去——这不是上游不支持，也不是设置没打开。
- 两个钩子现在和 DSH 自带的 pi-ai 路由一样按请求惰性解析：图片以 base64 data URL 进入 `messages`，`model_config.is_vl` 跟着模型能力走，和设置页显示的完全一致。
- `resolveImageAccess` 只服务于「给模型看的那句话」里的 normalized copy 路径；执行世界映射失败时退化成不带路径的文案，不会让整轮请求失败。
- `scripts/smoke.mjs` 增加图片轮次：没有附件存储时必须得到 `UNSUPPORTED_CONTENT`（把这次的问题钉住），接入后必须有一份 `image_url` data URL 到上游且 `is_vl` 仍为 true。

## 0.4.0

- **测试按钮**：`测连接`（只读账号接口，零消耗）、`测全部模型`（逐个测每个已开启模型）、以及每个模型行自己的 `测试`。
- `测连接` 不发对话：读网关的只读账号接口，就能证明凭据有效、网络可达、账号正常，不生成任何 token。
- 模型测试的成本控制做进设计里：只发一条 `ping`、输出上限 8 token、**读到第一个字节就断开**，不等回答写完、不解析 SSE。网关在生成前已校验凭据与模型 id，读到第一个字节就够判定。
- 判定分档而不是两态：可用 / 无输出 / 不支持 / 登录失效 / 积分不足 / 被限流 / 超时 / 网络失败。只有「网关明确拒绝该模型」才算模型不可用；超时和网络失败标为不确定，不诬告模型。
- 探测串行执行，避免并发触发限流把好模型报成被限流；只有花钱的模型测试需要确认，测连接不确认。
- 修掉两个真问题：`upstreamError` 把所有 429 都归一成额度错误，会让「被限流」误报成「积分不足」，探测改为按原始响应体区分；确认框复用了退出登录的文案，导致测试确认显示成「退出/取消」，已拆成 `确认/取消`。
- 测试 54 → 85。

## 0.3.0

- **每模型三项能力**：上下文窗口、图片输入、思考强度，都是覆盖层——没动的跟随目录，动过的标「已改」并可以「跟随目录」撤回（撤回是删记录，不是把今天的值写死）。
- 三项都真的落到请求上：上下文改 DSH 的预算，图片改 `input` 和上游 `is_vl`，思考强度改 `thinkingLevelMap` 与默认等级。
- 图片两个方向都能改：目录说纯文本的能打开，目录说有视觉的也能关掉；关掉后 DSH 附加图片就拒绝，shim 也会拦。
- 修掉一个真缺陷：`off` 原本映射成 `null`，会被 DSH 判为不支持而拒绝，导致思考关不掉。改成映射 `"none"` 后 `off` 可选，且不发推理标记。
- 模型行改成三列网格，每行对齐；开关关闭时收起它的能力设置。
- 测试 24 → 42，新增 18 个覆盖三项的解析、持久化、旧文件迁移、请求拦截和面板写入；新增 `scripts/capabilities.mjs` 在真实运行时验证三项都到达 pi-ai。

## 0.2.0

- **设置页重做**：页头 + 卡片布局，状态用「圆点 + 文字」而不是只靠颜色；余额做成主数字；模型从胶囊改成带开关的行。配色只用一个主题里真实存在的 token，每个都带字面兜底，暗色/亮色都能读。
- **逐模型开关**：每个模型一行开关，关掉的从模型选择器消失、残留请求在发出前被拒绝、刷新目录不重置、目录里没有的 id 自动清理。状态存在 `$DSH_HOME/.qwenwork-models-off.json`。
- 未登录时不再渲染空的模型卡片，登录等待态有独立样式（转圈 + 授权链接 + 取消），登录按钮不会和等待块同时出现。
- 测试从 16 个加到 24 个，新增 8 个覆盖开关的持久化、发现、请求拦截和面板路由。
- 新增 `scripts/client.mjs` 的三态渲染校验，和 `_preview` 的真实浏览器截图核对。

## 0.1.0

首个 DSH 版本，从 pi-qwenwork-provider 0.3.2 移植。

- 供应商 `qwenwork`：浏览器授权自己的千问办公账号，无需 API Key、无需粘贴验证码。
- 进程内回环 shim（`127.0.0.1`，随机端口 + 每进程随机密钥），把 DSH 的 OpenAI chat completions 请求改写为千问办公的签名请求，不再需要常驻 magpie。
- 随附并自动加载千问办公 2.1.0 官方 WASM 签名组件，按 SHA-256 识别版本。
- 模型目录跟随账号，落盘缓存，读不到时回落内置快照。
- 设置页：登录 / 取消 / 退出、积分余额、套餐、模型列表与刷新、签名组件诊断。
- 思考等级压成千问办公的单一推理开关。
- 16 个测试覆盖签名链路、错误映射、凭据存储、目录缓存和设置页路由。
