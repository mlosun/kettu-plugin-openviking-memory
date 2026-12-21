# kettu-plugin-openviking-memory

Kettu 插件：在 Kettu 里**搜索、浏览、读取 OpenViking 记忆**，并能在输入框用 `@` 搜一条记忆附给当前 Agent。
非官方第三方插件，与 OpenViking / 火山引擎无关，只调用它的 HTTP API，**只读**（不写 OV）。

**🎉 已在 Kettu Marketplace 上架**：`@mlosun/openviking-memory`，当前公开版本 `0.1.0`（审核已通过）。

## 安装与设置

1. Kettu 里的市场 › 发现 › 搜「OpenViking 记忆」→ 安装（开发时改代码则用：市场 › 添加 › **From a folder on this computer** › **Plugin folder** → 选本目录）
2. 插件页设置（都保存后生效）：
   - **OpenViking 地址**（必填）：填 `http://127.0.0.1:1933`，然后**按回车或点输入框外**保存
     （Kettu 对这类设置没有保存按钮，是失焦保存；`network.custom` 也只授权**你保存过的** url 设置，
     manifest 默认值不算，所以不能只填 key 就跳过地址）
   - **API Key**（必填）：`ovcli.conf` 里那把 `api_key`（secret 设置存系统钥匙串）
   - **记忆树根目录**（三档）：默认 `我的记忆（viking://~/memories）`；可选 `个人区（viking://~/）` 或 `整个 OpenViking（viking://）`
   - **@ 引用范围**：同一套三档 —— 默认也是 `我的记忆（viking://~/memories）`；可选 `个人区（viking://~/）` 或 `整个 OpenViking（viking://）`

插件安装与市场机制见 Kettu 文档：<https://www.kettu.sh/zh-CN/docs/plugins/>
从文件夹安装的插件，改完代码在市场里点「从文件夹重载」即可。

## 你的 key 怎么被对待

- **存哪**：secret 设置由 Kettu 加密保存在系统钥匙串，落在用户数据目录的 `market-keys.json`；界面只显示「已设置 / 未设置」
- **谁能读**：只有插件自己的脚本（`settings.secret('key')`）；agent 看不到也改不了；别的插件读不到
- **脚本拿它做什么**：只做 `Authorization: Bearer <key>` 发往你填的 OpenViking 地址。不写进 `storage`、不进日志、错误文案、界面文字
- **自己核对**：全仓库只有一处读 key —— `sh.kettu/main.js` 的 `request()`，搜 `settings.secret` 就这一处
- **权限**：只要 `network.custom`（只放行你**保存过**的那个 url 设置里的源，支持本机 HTTP）+ `prompt.attach`（`@` 提及）

## 放在哪 / 从哪进

| 位置 | 插件里的声明 | 入口 |
| ------ | ------ | ------ |
| 侧边面板（表单，标题「OpenViking 记忆」） | 视图 `search`（form，`pane: true`） | 会话右侧面板 →「插件」分组 → OpenViking 记忆 |
| 搜索结果 / 记忆树 / 详情 / 总览 | 视图 `results` / `tree` / `memory` / `overview` | 表单提交后、点某一行、底部「总览」「记忆树」按钮 |
| `@` 搜记忆 | 提及源 `memories` | 输入框打 `@` 后直接输入关键词，选中发送即附上全文 |
| 一行「记忆 7173 条」 | `status.set` | 插件名下面（打开总览后设） |

插件自己的页面（插件主页）不再放入口视图，只留设置和「出现在哪」。

- **搜索表单**：关键词（必填）+ 范围（全部 / 记忆 / 资源 / 技能，默认全部，就是 OV `search/find` 的 `context_type`）；
  提交后在本面板内跳转到结果。底部只有「总览」「记忆树」两个按钮
- **结果行**：标题（记忆取正文一级标题、跳过 Summary 这类通用标题，否则用文件名；资源/技能取摘要首行）、副标题（摘要余下）、徽标（记忆/资源/技能 + 类别如「事件」）、行末相似度；点一行进详情。
  记忆与资源的目录摘要文件（`.abstract.md` / `.overview.md`）不列出来（技能保留）
- **详情**：正文 Markdown 全文（最多 20,000 字，超出截断；整篇超过 Kettu 256 KB 响应上限时自动退回只读前 400 行并注明）
  + 类型 / 分类 / 相似度 / URI / tags。记忆树进来的详情标题取正文一级标题，没有就用文件名（去 `.md`）。
  正文若以 YAML `--- … ---` frontmatter 开头（如技能的 `.abstract.md`），frontmatter 会被拆出来压平成字段（嵌套用点号，如 `generated_by.component`），正文只留 Markdown；
  含 NUL 字节的二进制文件（比如树里点到的图片）不给展示，提示「这个文件不是文本，读不了」
- **记忆树**：从设置 `记忆树根目录` 选的那层开始（默认 `我的记忆`，即 `viking://~/memories`；选 `整个 OpenViking` 时从 `viking://` 根列 `user/` `resources/` `system/`）逐层列目录（最多 200 条，不分页）：
  目录再进一层，文件点开同一个详情视图；文件行末显示大小；顶栏 `scope` 显示 `viking://` + 路径最后 3 段。
  没有可点的面包屑（Kettu 顶栏文字不能点，也不另画祖先行），回上一层用 Kettu 自带的返回箭头。
  超过 Kettu 200 字参数上限的 uri 会存成短 id `node`（storage 的 `tree:<hex>`，保留最近 100 条）；失效时提示「记录已过期，请重新打开记忆树」
- **总览**：**单行层级列表 + 条形图**：
  - 顶层「记忆总数」（图标 + 行末 `7173`）
  - 分组行「分类分布 / 冷热分布 / 长期未访问」（带图标、无数字）
  - 子项是**单行**：`　　├ 事件`（全角缩进 + 树形连接符，最后一个用 `└`），**计数在徽标里**，**行末右对齐条形图 + 百分比**（`██████░░░░  59%`）；分类按数量降序
  - 顶层叶子「最老记忆 `99.8 天前`」
  没有悬停说明、没有解释段落；百分比相对各自分组总数（分类、未访问相对记忆总数，冷热相对三者之和）
- **`@` 菜单**：范围由设置 `@ 引用范围` 决定，**与记忆树根目录同一套三档**——
  - `我的记忆（viking://~/memories）`（默认）：`target_uri: viking://~/memories`
  - `个人区（viking://~/）`：`target_uri: viking://~/`（我的记忆 + 项目记忆 + 个人技能 / 私有资源）
  - `整个 OpenViking（viking://）`：不带 `target_uri`（个人区 + 共享资源 / 技能）
  最多 8 条按分数排，2.5 秒超时；跳过 `.abstract.md` / `.overview.md`（技能保留）；
  **标题**：记忆 / 资源用文件名去 `.md`，技能用技能名；**副标题**直接显示路径（只去掉 `viking://` 前缀，不翻译）：用户目录 `user/<id>/` 缩写成 `~/`，其余从根 `/` 开头；
  如 `~/memories/events/2026/12/20/Kettu 插件点子.md`、`~/peers/cnb.cool-mlosun-self-obsidian/memories/entities/工具/kettu.md`、`/resources/openviking/docs/zh/about.md`、`~/skills/daily-report/`（技能只显示目录）；
  发送时读全文（最多 16,000 字）附给 agent

## OpenViking 的目录结构（和记忆树的关系）

OV 是 `viking://` 虚拟文件系统，完整结构大概三层：

- `viking://` 根：`user/`（用户区）、`resources/`（资料库，工具体系/文档等）、`system/`（系统）
- `viking://user/mlosun/`（也就是 `viking://~/`）：`memories/` 长期记忆、`skills/` 技能、`resources/`、`sessions/`、
  `peers/`（按项目分的同级记忆区，如 `peers/cnb.cool-mlosun-self-obsidian/memories/`）、`privacy/`、`temp/`
- `viking://~/memories/` 里：`preferences/`、`entities/`、`events/`、`cases/`（案例）、`experiences/`（经验）、
  `trajectories/`、以及 `profile.md`、`identity.md`、`soul.md` 等文件，每个目录下再按主题/日期分

本插件的**记忆树与 `@` 引用默认都在「我的记忆」（`viking://~/memories`）**，设置里可分别切到「个人区（`viking://~/`）」或「整个 OpenViking（`viking://`）」（同一套三档）；
切到整个 `viking://` 时记忆树看到的就是上面这整套虚拟文件系统（和 Studio 一致）；搜索范围选「全部」时可搜记忆 / resources / skills。

## 口径与限制

- 调用：`POST /api/v1/search/find`（`{ query, limit, context_type? }`）、`GET /api/v1/content/read?uri=…`、`GET /api/v1/stats/memories`
- `query` 为空时 OV 会 400，所以空关键词不联网，直接提示先输入
- 结果最多 20 条，按 记忆 → 资源 → 技能 的顺序；`@` 按设置的范围搜、按分数从高到低
- 相似度来自 OpenViking `search/find` 返回的 `score`（它自己检索的相关度：向量召回分，配置了 rerank 模型时用 rerank 分），0–1，插件只显示两位小数；不是插件算的
- 搜索词会把各种空白归一成一个空格再 trim；OpenViking 返回 400（把搜索词当空）时，搜索当作没找到、`@` 当作空结果，不报错也不写错误日志
- 短 id 映射：结果存 `storage` 的 `results`（`r1`…），`@` 结果存 `mention:ov1`…（每次 `@` 搜索先清旧键），
  记忆树里超过 200 字的 uri 存 `tree:<hex>`（保留最近 100 条）；
  因为 OV 的 uri 可能超过 Kettu 的菜单项 128 字 / 视图参数 200 字上限，详情按短 id 回查
- 超时：搜索 8s、`@` 搜索 2.5s、读正文 8s、`@` 读正文 4.5s、总览 8s

## 错误文案（都不含 key 与响应体）

还没填 OpenViking API key，请到插件设置里改 · OpenViking 地址填得不对，请到插件设置里改 ·
先在插件设置里填好并保存 OpenViking 地址（如 http://127.0.0.1:1933）（地址没保存、`network.custom` 没授权时）·
OpenViking key 不对或没权限，请到插件设置里改 · OpenViking 上没有这条内容 · OpenViking 返回 HTTP `<状态码>`，稍后再试 ·
OpenViking 返回的内容看不懂 · 连不上 OpenViking，检查地址和网络后重试 · 这条内容超过 256 KB 的读取上限，读不了 ·
先输入关键词 · 查不到总览 · 查不到目录 · 这条结果已过期，请重新搜索 · 这条记忆已过期，请重新 @ 搜索 ·
这个目录记录已过期，请重新打开记忆树 · 这个文件的记录已过期，请重新打开记忆树 · 这个文件不是文本，读不了

## 开发

```bash
npm run typecheck   # npx 拉 typescript 跑 tsc --noEmit：查 sh.kettu/main.js 与 plugin.json
npm test            # node --test test/：假 kettu 驱动 main.js
```

**插件目录里别装 `node_modules`**（符号链接会被 Kettu 拒装），类型检查走 `npx --package typescript`。
`index.d.ts` 拷自 Kettu `packages/plugin-api`（0.1.86，MIT），Kettu 更新后换一份即可。

## 文档

- 设计：[`docs/design.md`](docs/design.md)
- 界面草图：`docs/demo/openviking-memory-demo.html`（浏览器直接打开）

## 非官方声明

非官方第三方插件，与 OpenViking 项目、火山引擎（Volcano Engine）均无隶属或背书关系，也不代表官方立场；
只调用你自己填的 OpenViking 服务的公开 HTTP API（只读）。OpenViking 是开源项目：<https://github.com/volcengine/OpenViking>。
图标（`assets/icon.png`，512×512）由 OpenViking 仓库自带的官方 logo SVG（`frontend/docs/docs/public/logo-dark.svg`）配官方深色底 `#07090D` 渲染而成，形状与颜色未改动；仅用于标识本插件，不代表 OpenViking 官方背书。

## 许可

插件代码 MIT，见 [`LICENSE`](LICENSE)；`index.d.ts` 来自 Kettu `packages/plugin-api`，MIT 许可。
