# OpenViking 记忆插件 · 设计

## 为什么

OpenViking 官方没给 Kettu 做集成，但 Kettu 里每天都会遇到「这条之前记过，帮我找出来」的时候。这个插件在 Kettu 里
提供 OpenViking 记忆的**只读搜索、阅读与总览**，并让输入框 `@` 能直接把一条记忆附给当前 agent。

## 数据与接口

插件自己连 OpenViking 的 HTTP API（默认 `http://127.0.0.1:1933`），`Authorization: Bearer <key>`：

- `POST /api/v1/search/find`，body `{ query, limit, context_type? }` →
  `result.memories / resources / skills`，每条 `{ context_type, uri, level, score, abstract, tags }`
  （`query` 为空会 400，所以必须先有搜索词）
- `GET /api/v1/content/read?uri=…` → `result` 是这条内容的 Markdown 全文
- `GET /api/v1/stats/memories` → `result.{ total_memories, by_category, hotness_distribution, staleness }`

设置四项：

- `url`（`url` 类型，必填，**不写 default**——Kettu 的 `network.custom` 只授权用户亲手保存过的 url 设置，写默认值会被误以为已就绪）
- `key`（`secret`，必填，存系统钥匙串，不回显、不写 `storage`、不进日志 / 错误文案）
- `treeRoot`（select，默认 `viking://~/memories`）：记忆树根目录
- `mentionScope`（select，默认 `viking://~/memories`）：`@` 引用范围

后两者共用同一套三档：`viking://`（整个 OpenViking）/ `viking://~/`（个人区）/ `viking://~/memories`（我的记忆）。
权限：`network.custom`（只放行设置里填的那个源）、`prompt.attach`（`@` 提及）、`sessions.summary`（活动页取当前会话上下文）、`sessions.content`（读当前会话工具调用）；最低 Kettu 版本 0.1.98。

## 界面

入口只有侧边面板 `activity`（`page`，`pane: true`，标题沿用「OpenViking 记忆」，默认页内容为活动）；`search` / `overview` / `tree` / `results` 不再是入口，全部改成 `page` 视图，第一个块是同一组顶部切换按钮（`tabBlock`：活动 · 搜索 · 总览 · 记忆树，顺序与位置一致，当前页那个 `primary` 激活态、其余描边），后面接 list / form / empty 块；插件自己的页面不放入口视图（只留设置与「出现在哪」）。

1. **搜索页**（`search`，page）：顶部是 `tabBlock` 切换按钮 + `form` 块（关键词必填 + 范围：全部 / 记忆 / 资源 / 技能，默认全部，就是 OV `search/find` 的 `context_type`）；
   提交按钮「搜索」。
   `view.action`：空关键词回 `先输入关键词`；成功回 `open: results` + `params: { q, scope }`
2. **搜索结果**（`results`，page）：调 `/search/find`，最多 20 行，按 记忆 → 资源 → 技能 的顺序合并：
   记忆与资源的 `.abstract.md` / `.overview.md` 目录摘要跳过（技能保留）；标题：记忆取 `abstract` 一级标题、
   跳过 Summary 这类通用标题，否则文件名（去 `.md`）；资源/技能取摘要首行；副标题（摘要余下部分，最长 200 字）、
   徽标（记忆 / 资源 / 技能 + `memory_type` 中文类别如「实体」「偏好」「事件」「案例」）、
   行末 = 相似度（`0.77`）；点一行进详情。没结果 → 空状态「没找到相关记忆」（`search` 图标 +「重新搜索」按钮，`open: search`）；
   空关键词 → 空状态「先输入关键词」+「去搜索」；出错 → 空状态「查不到结果」+ 下面那句错误文案 +「重试」按钮（`view.action: retry`）
3. **记忆详情**（`memory`，detail）：`/content/read` 的 Markdown 全文放 `body`（截断到 2 万字），
   `fields` 列 URI（等宽）、类型、类别、相似度、tags；Kettu 自带返回箭头
4. **记忆总览**（`overview`，page）：`/stats/memories` → `stats` 指标卡 + `chart` 原生图表：
    - 指标卡（窄栏自动 2×2）：`记忆总数`（`database`，值 7173）、`最老记忆`（`calendar`，`value: 99.8, unit: '天前'`）、
      `7 天未访问` / `30 天未访问`（`clock`，值 + `note: '占全部 N%'` + `progress`，记忆总数 0 时不带 progress）；
      没有 `staleness` 字段时只留能拿到的指标卡
    - `分类分布`（`chart: 'donut'`）：labels 为分类中文名（未知分类用原始 key），按数量降序，忽略 0 条分类，
      `series: [{ name: '记忆总数', values: [...] }]`；超过 6 类时 Kettu 原生 donut 保留前 5 名、其余合并为「其他」，图例显示条数与占比
    - `冷热分布`（`chart: 'bar'`、`size: 'small'`）：labels `冷` / `温` / `热`，值为条数（保留 0 值柱位）
    - 没有正数分类 / 热度和为 0 时省略对应图表，不塞空图；没有悬停说明、没有解释段落；
      指标卡百分比文字按四舍五入（`shareText`：0 为 `0%`，0 < x < 1% 为 `<1%`，total 为 0 时 `0%`）
    - 请求失败 → 空状态「查不到总览」+ 错误文案 + `alert` 图标 +「重试」按钮（`view.action: retry` 调 `views.refresh`）
    - 统计缓存：`/stats/memories` 响应存模块内存 + `storage` 的 `stats:cache`（`{ at, result }`），60 秒内重开直接复用；
      过期或重启后先用旧结果渲染，后台并发合并请求刷新（`statsPending` 单飞），值变化才调 `views.refresh`（`view: overview, params: {}`）
5. **记忆树**（`tree`，page）：`GET /api/v1/fs/ls?uri=…&limit=200` 从设置 `treeRoot` 选的那层开始
   （`treeRoot` 三档：`viking://` 整个 / `viking://~/` 个人区 / `viking://~/memories` 我的记忆（默认），`treeRootSetting` 校验非法值退回默认）逐层浏览（不分页）：
   目录行 → `tree`；文件行 → `memory`；`scope` 显示 `viking://` + 路径最后 3 段；文件行末显示大小（B/KB/MB）；
   OpenViking 官方规范目录结构里的固定骨架在 `badges` 放 `{ text: '内置', tone: 'neutral' }`（`builtinVikingOf`）：
   根命名空间 `resources` / `system` / `user` / `agent`；用户根（`user/<id>` 或 `~`）下 `memories` / `peers` / `privacy` / `resources` / `sessions` / `skills` / `temp` / `tools`；
   `agent` 下 `skills` / `tools`；`peers/<peer>` 下 `memories` / `resources`；`memories` 下直接一层的 6 个内置记忆类型目录与 `profile.md` / `identity.md` / `soul.md`。
   用户自建目录/文件、资源里的具体内容与更深层目录不标；
   没有可点的面包屑（Kettu 顶栏 scope 不可点，也不画祖先行），回上层用 Kettu 自带返回箭头。
   uri 超过 200 字参数上限时改为短 id `node`：`tree:<hex>` 存 storage（保留最近 100 条，`pruneTreeRefs`），
   `tree` 与 `memory` 的 `view.data` 都支持 `params.node` 解析（`uriFromParams`）；失效的 node 给空状态「这个目录记录已过期」（`folder` 图标 +「回到记忆树根目录」`open: tree` 按钮）；
   读取失败给空状态「查不到目录」+ 错误文案 +「重试」与「回到记忆树根目录」两个按钮；空目录保持普通空状态（不加按钮）
6. **详情**（`memory`，detail）：支持搜索结果短 id（`params.id`）与记忆树 uri（`params.uri`）；记忆树条目标题取正文
   一级标题（`# …`），没有就用文件名（去 `.md`）；读全文后把开头
   YAML frontmatter 拆出来压平成字段（嵌套用点号，如 `generated_by.component`；最多 20 项），正文只留 Markdown；
   含 NUL 字节的二进制文件拒绝展示（`这个文件不是文本，读不了`）
7. **`@` 提及搜记忆**（`mentions` 源 `memories`，需 `prompt.attach`）：
   - `mention.search`：范围由设置 `mentionScope` 决定，与记忆树根目录 `treeRoot` 共用同一套三档（`viking://` / `viking://~/` / `viking://~/memories`，默认 `viking://~/memories`）：
     `viking://~/memories` → 带 `target_uri`，只搜我的记忆；
     `viking://~/` → 带 `target_uri`，搜个人区（含项目记忆/技能/私有资源）；
     `viking://` → 不带 `target_uri`，搜整个 OpenViking；后两档会把资源/技能结果也映射进菜单；
     `limit: 8`、2.5 秒超时；跳过 `.abstract.md` / `.overview.md`（技能保留），按分数从高到低取 8 条；
     标题：记忆/资源 = 文件名去 `.md`，技能 = `skills/<name>` 的 name；副标题直接显示条目在 OV 里的路径
     （`displayPath`：只去掉 `viking://`，用户目录 `user/<id>/` 缩写成 `~/`、其余从 `/` 开头，并解码；
     如 `~/memories/entities/工具/kettu.md`、`~/peers/cnb.cool-mlosun-self-obsidian/memories/events/2026/12/20/x.md`、
     `/resources/openviking/docs/zh/about.md`；技能只显示目录 `~/skills/<name>/`）；行末 = 相似度；
     结果用短 id（`ov1`…`ov8`）存进 `storage`（`mention:*`，每次先清旧键），因为 OV 的 uri 可能超过菜单项的 128 字上限
   - `mention.content`：按短 id 取回 uri → `/content/read` → `{ title, text }`（正文截断到 16,000 字），
     5 秒内返回；找不到映射就说「这条记忆已过期，请重新 @ 搜索」
8. **status 一行**：打开总览成功后 `status.set('记忆 7173 条')`（文案没变不重复调）

相似度直接显示 OV `/search/find` 返回的 `score`（向量召回分；配置 rerank 时是 rerank 分），插件不计算。

## 口径与文案

- 错误文案（都不含 key 与响应体）：
  - 没填 key → `还没填 OpenViking API key，请到插件设置里改`
  - 地址没保存 / `network.custom` 没授权 → `先在插件设置里填好并保存 OpenViking 地址（如 http://127.0.0.1:1933）`
  - 地址不是 http(s) → `OpenViking 地址填得不对，请到插件设置里改`
  - 401 / 403 → `OpenViking key 不对或没权限，请到插件设置里改`
  - 404 → `OpenViking 上没有这条内容`
  - 其他非 2xx → `OpenViking 返回 HTTP <状态码>，稍后再试`
  - 连不上 / 超时 → `连不上 OpenViking，检查地址和网络后重试`
  - 响应看不懂 / 缺字段 → `OpenViking 返回的内容看不懂`
  - 响应超过 Kettu 的 256 KB 上限 → 读全文时自动退回 `&limit=400` 行重试并注明；仍失败才报 `这条内容超过 256 KB 的读取上限，读不了`
  - 空搜索词 → `先输入关键词`
  - 短 id 查不到 → `这条结果已过期，请重新搜索` / `这条记忆已过期，请重新 @ 搜索`
  - 记忆树的 node 失效 → `这个目录记录已过期，短 id 已清理，请重新打开记忆树根目录`（目录）/ `这个文件的记录已过期，请重新打开记忆树`（详情）
  - 二进制文件 → `这个文件不是文本，读不了`
- `network.fetch` 超时：搜索 8 秒、`@` 搜索 2.5 秒、`@` 取正文 4.5 秒、读正文 8 秒、总览 8 秒、活动 8 秒、快照接口 8 秒；活动匹配 + 快照阶段总预算 18 秒（避免超过 Kettu `view.data` 30 秒上限）
- 列表只读，没有任何写操作；不做 `memoryBackend`、不做自动召回/捕获
- 显示文案默认中文；`title` 用 `{ "zh-CN": …, "en": … }`

## 平台约束（决定了上面的做法）

- 沙盒只给全局 `kettu`，不能读 `~/.openviking/ovcli.conf` → 所以 url 与 key 由用户在插件设置里填一次
- `params` 每个值 ≤ 200 字、最多 8 项；菜单项 id ≤ 128 字、标题 ≤ 200、副标题 ≤ 300、`end` ≤ 40
- `@` 搜索 3 秒内不返回就跳过；`mention.content` 5 秒；详情 `body` ≤ 20,000 字；附件 `text` ≤ 16,000 字
- `service` 请求都是 `network.fetch`（256KB 响应上限），响应用 `JSON.parse` 前先防非 JSON

## 文件

`plugin.json` · `sh.kettu/main.js` · `test/main.test.mjs` · `index.d.ts`（拷自 Kettu 0.1.98 `packages/plugin-api`，MIT；`files.d.ts` 已并入）·
`manifest.check.ts` · `tsconfig.json` · `package.json` · `LICENSE` · `assets/icon.png` · `README.md` · `docs/design.md` · `docs/demo/openviking-memory-demo.html`

目录：`~/CNB/kettu-plugin-openviking-memory/`，不装 `node_modules`（`typecheck` 走 `npx --yes --package typescript tsc --noEmit`）。

## 非官方声明

非官方第三方插件，与 OpenViking / 火山引擎无关；仅调用其公开 HTTP API。
图标 `assets/icon.png`（512×512 PNG）：OpenViking 仓库官方 logo SVG（`frontend/docs/docs/public/logo-dark.svg`）配官方深色底 `#07090D` 渲染，形状颜色未改。


## 本会话活动（2026-12-23 增）

- 新视图 `activity`（`page`，`pane: true`，标题沿用「OpenViking 记忆」，侧边面板唯一入口）与 `activity-detail`（detail）；`search` / `results` / `tree` / `overview` 都改成 `page` 视图，顶部第一个块是 `tabBlock` 切换按钮（当前页 `primary`）；权限增 `sessions.summary`（取 `view.data` 的 `context.session`，知道当前侧边栏是哪个会话）与 `sessions.content`（`sessions.read({ tools: true })` 读工具调用）；`kettu` 最低版本 0.1.98。
- 两层来源：① 工具调用层（`sessions.read` 最多 5 页 × 20 轮，筛 `openviking_*`：read → 读取；search/grep/glob/list/tree → 查询；edit/write(非 create) → 修改；write(create)/remember → 新增；forget/forget_memory → 删除；失败/取消跳过；health 等不认）；② 会话提交后自动抽取（探针=本会话用户发言片段最多 4 条，一条用户文字都没有时才退回工具入参片段；在 `mod_time` 不早于会话创建前 5 分钟、按与 `updatedAt` 接近程度排序的 ≤12 个候选里用 `POST /api/v1/sessions/history` 搜到 OV 会话，匹配存 `activity:match`（未命中缓存 60 秒，新轮次/updatedAt 变化即失效；同一候选的多个探针并行发），匹配与快照总预算 18 秒 → `/api/v1/snapshot/log`（每页 100 条 × 最多 5 页 = 500 条，翻到早于会话创建前 1 小时就停）筛带 `sessions/<ov会话 id>` 的提交（≤20 个）→ `/api/v1/snapshot/diff-paths`（每批 4 个并发）得 added/modified/deleted）。
- 行：按时间倒序不分组，活动徽标在 `badges` 首位、不配 `icon`；副标题写来源；行末自动抽取给 HH:MM，工具调用给「第 N 轮」；
  列表上方一行 `heading`（level 2，`clock` 图标，`本会话活动`，不写 description，`badges` 只放数量 > 0 的类型，颜色与行内徽标一致：查询/读取 `info`、新增 `success`、修改 `warning`、删除 `danger`）；`scope` 只留 `本会话`。
- 详情：条目存 `storage` 的 `activity:current`（带 `sessionId`；当前侧边栏 `context.session.id`、`params.s`、存下的 `sessionId` 任一不一致就抛过期；活动结果为空/出错时删掉该键）；读取给 `/api/v1/content/read` 全文（拆 frontmatter、2 万字上限）；查询给命中 URI 清单；工具修改给新旧对比；自动抽取给 `/api/v1/snapshot/diff` 的 `diff_text`（截 1.2 万字）；删除给被删 URI；过期 / 切会话 →「这条活动记录已过期，请重新打开本会话活动」。
- 没在会话侧边栏里打开（无 `context.session`）→ 空状态「请在会话侧边栏里打开」（`info` 图标 +「去搜索记忆」`open: search`）；会话读取失败 →「查不到本会话的活动」+「重试」；OV 侧失败不拖垮工具调用层，两层都空才显示错误空状态「查不到 OpenViking 活动」+「重试」；暂无活动 →「这个会话里还没有 OpenViking 活动」+「去搜索记忆」。

## 空状态与重试（2026-12-25 增）

- `emptyBlock(title, description, options?)` 增加 `icon` 与 `actions`（Kettu `empty` 块原生支持），没有 options 时输出仍是 `{ type: 'empty', title, description? }`。
- `view.action` 新增 `retry`：收到后 `kettu.call('views.refresh', { view, params })` 重读当前页（不返回 `open`，不换页）；`open` 类按钮直接由 `ViewAction.open` 跳转，不需要脚本分支。
- 空状态动作表：

| 页面 / 场景 | 图标 | 按钮（`open` 或 `retry`） |
| --- | --- | --- |
| 活动 · 未在会话侧边栏打开 / 暂无活动 | `info` / `clock` | 去搜索记忆（`open: search`） |
| 活动 · 会话读取失败 / OV 失败 | `alert` | 重试（`retry`） |
| 记忆树 · 短 id 过期 | `folder` | 回到记忆树根目录（`open: tree`，无参数） |
| 记忆树 · 读取失败 | `alert` | 重试（`retry`）+ 回到记忆树根目录（`open: tree`） |
| 搜索结果 · 无结果 / 400 | `search` | 重新搜索（`open: search`） |
| 搜索结果 · 缺关键词 | `search` | 去搜索（`open: search`） |
| 搜索结果 / 总览 · 请求失败 | `alert` | 重试（`retry`） |
| 目录为空 | 无 | 无（保持普通空状态） |
