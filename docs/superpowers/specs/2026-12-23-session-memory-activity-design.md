# 本会话活动（记忆审计）· 设计

日期：2026-12-23

## 意图与原因

用户每天和 AI 聊得很多，却无法清晰 review 到：本次会话里 agent 读取了哪些 OpenViking 记忆、又新增 / 修改 / 删除了哪些。已有的搜索 / 记忆树 / 总览只能看到「库里有什么」，看不到「这个会话做了什么」。本设计在插件的侧边栏新增一个「本会话活动」视图，把当前会话对 OpenViking 记忆的查、读、增、改、删按时间倒序列出来，逐条点开看正文或 diff。

## 目标

- 侧边栏面板跟着当前会话走，显示**当前会话**的 OpenViking 活动。
- 覆盖四类写操作与两类读操作：查询 / 读取 / 新增 / 修改 / 删除。
- 同时覆盖两层来源：会话里的 `openviking_*` 工具调用，以及会话提交后 OpenViking 自动抽取的记忆变更。
- 点一行能看详情：读过的全文、查询命中清单、修改的前后 diff、删除的内容。

## 非目标

- 不做跨会话的总览 / 筛选 / 分页（全局时间线）。
- 不提供写入 / 编辑 / 删除 OpenViking 的入口（仍然只读）。
- 不改 OpenViking 服务端，不改插件设置项。

## 约束

- 插件脚本运行在 Kettu 的沙盒里，只能调用插件 API（`index.d.ts` 版本 1）与已保存的 OpenViking 地址。
- 侧边栏当前会话来自 `view.data` 的 `context.session`，需要 `sessions.summary` 权限，且要求 Kettu ≥ 0.1.98。
- 读会话的工具调用需要 `sessions.content` 权限。
- 列表视图最多 200 行，详情正文最多 20,000 字；`params` 每项不超过 200 字。

## 实现方案

选了「Kettu 侧边栏的会话级活动面板」，其余两条路线（每日记忆变更日报推送、对话内即时提示）不选：前者不能逐条点开确认，后者只覆盖当次对话且依赖 agent 配合。

1. **当前会话**：`view.data` 的 `context.session`（`id` / `createdAt`），没有就提示「请在会话侧边栏里打开」。
2. **工具调用层**（查 / 读 / 增 / 改 / 删）：`sessions.read({ id, tools: true })` 从最新分页往旧读，最多 5 页 × 20 轮，保持原顺序；筛出 `openviking_*`（`read` / `search` / `grep` / `glob` / `list` / `tree` / `edit` / `write` / `remember` / `forget`），失败或取消的调用跳过。
3. **会话提交后自动抽取的变更**：用本会话的用户发言片段当探针（最多 4 条，一条用户文字都没有时才退回工具入参片段；匹配 + 快照阶段总预算 18 秒），在 `mod_time` 不早于会话创建前 5 分钟、最多 12 个候选会话（按与会话更新时间的接近程度排序）里用 `POST /api/v1/sessions/history` 搜到对应的 OV 会话，匹配结果缓存到 `storage` 的 `activity:match`；再拉 `/api/v1/snapshot/log?paths=<用户根>/memories&limit=100&offset=…`（最多 5 页，共 500 条，翻到早于会话创建的提交就停），筛出提交信息里带 `sessions/<ov会话 id>` 的提交（最多 20 个），逐个查 `/api/v1/snapshot/diff-paths` 得到 added / modified / deleted 清单。
4. **列表行**（`activity`，`page`，`pane: true`，标题沿用「OpenViking 记忆」，侧边面板唯一入口，默认页）：按时间倒序、**不分组**；活动徽标放在 `badges` 数组第一位（Kettu 侧 rendering），不配 `icon`；副标题写来源（`openviking_read`、`openviking_search · 命中 N 条`、`会话提交后自动抽取 · 经验`）；行末自动抽取给时间（HH:MM，来自快照提交时间），工具调用给轮次（`第 N 轮`）。顶部 `scope` 是 `本会话` 加一行五类计数（`查询 n / 读取 n / 新增 n / 修改 n / 删除 n`）。活动 / 搜索 / 总览 / 记忆树 / 搜索结果都是 `page` 视图，第一个块是同一组顶部切换按钮 `tabBlock`（顺序、样式、位置一致，当前页 `primary` 激活态、其余描边；点按钮用 `open` 切视图）；`search` 不再单独是 pane 入口。
5. **详情**（`activity-detail`，detail）：活动条目存 `storage` 的 `activity:current`（`{ sessionId, items }`），行点击带 `{ s, id }` 回来；当前侧边栏 `context.session.id`、`params.s` 与存下的 `sessionId` 任一不一致、记录不在就提示「这条活动记录已过期，请重新打开本会话活动」；活动结果为空或出错时删掉 `activity:current`。读取 → `/api/v1/content/read` 全文（拆 frontmatter、2 万字上限）；查询 → label + 命中的 URI 清单；工具修改 → `old_string` / `new_string` 对比；自动抽取 → `/api/v1/snapshot/diff` 的 `diff_text`（1.2 万字上限）；写入 / 记忆记提 → 内容代码块；删除 → 被删 URI。

## 由我决定的部分

- 会话匹配探针上限：4 条用户发言片段（无用户文字时用工具入参片段）；候选会话 12 个；匹配按用户文字/工具入参片段搜索（实测 OV 会话历史搜不到工具 call id），找不到匹配就只显示工具调用层，不影响列表。
- OV 侧出错（连不上、key 不对）时不拖垮工具调用层；两层都空才把错误写进空状态。
- 列表标题：读 / 写条目取文件名去 `.md` 或搜索词；详情标题优先取正文一级标题。
- 活动条目只存渲染所需的精简字段（正文 / 修改前后各截 1200 字）。
