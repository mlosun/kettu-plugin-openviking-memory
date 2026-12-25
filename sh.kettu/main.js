// @ts-check
/// <reference path="../index.d.ts" />

// OpenViking 记忆插件：只读搜索 / 浏览 OpenViking 记忆，并在输入框 @ 提及里搜记忆附给 agent。
// 沙盒里只有全局 `kettu`；上半是纯函数（测试直接调），下半是取数与事件接线。

const DEFAULT_URL = 'http://127.0.0.1:1933'
const FIND_PATH = '/api/v1/search/find'
const READ_PATH = '/api/v1/content/read'
const STATS_PATH = '/api/v1/stats/memories'
const STATS_CACHE_KEY = 'stats:cache'
const STATS_CACHE_TTL = 60_000
const FS_LS_PATH = '/api/v1/fs/ls'
const MENTION_TARGET_URI = 'viking://~/memories'
const SCOPE_ROOTS = ['viking://', 'viking://~/', 'viking://~/memories']
const TREE_REF_PREFIX = 'tree:'
const TREE_REF_KEEP = 100
const PARAM_VALUE_MAX = 200
const RESULTS_KEY = 'results'
const MENTION_PREFIX = 'mention:'
const SNAPSHOT_LOG_PATH = '/api/v1/snapshot/log'
const SNAPSHOT_DIFF_PATHS_PATH = '/api/v1/snapshot/diff-paths'
const SNAPSHOT_DIFF_PATH = '/api/v1/snapshot/diff'
const SESSIONS_LIST_PATH = '/api/v1/sessions'
const SESSIONS_HISTORY_PATH = '/api/v1/sessions/history'
const ACTIVITY_KEY = 'activity:current'
const ACTIVITY_MATCH_KEY = 'activity:match'
const ACTIVITY_PAGE_TURNS = 20
const ACTIVITY_MAX_PAGES = 5
const ACTIVITY_MAX_ROWS = 200
const ACTIVITY_MAX_CANDIDATES = 12
const ACTIVITY_MAX_COMMITS = 20
const ACTIVITY_LOG_PAGE = 100
const ACTIVITY_LOG_PAGES = 5
const ACTIVITY_TOOL_OUTPUT = 4_000
const ACTIVITY_FIELD_MAX = 1_200
const SNAPSHOT_DIFF_MAX = 12_000
const TIMEOUT_ACTIVITY = 8_000
const TIMEOUT_SNAPSHOT = 8_000
const ACTIVITY_BUDGET = 18_000
const ACTIVITY_MISS_TTL = 60_000
const ACTIVITY_DIFF_PARALLEL = 4
/** @type {Record<ActivityKind, string>} */
const ACTIVITY_LABELS = { read: '读取', query: '查询', add: '新增', edit: '修改', del: '删除' }
/** @type {Record<ActivityKind, ViewBadge['tone']>} */
const ACTIVITY_TONES = { read: 'info', query: 'info', add: 'success', edit: 'warning', del: 'danger' }

const RESULT_LIMIT = 20
const MENTION_LIMIT = 8
const MAX_TITLE = 80
const MAX_SUMMARY = 200
const MAX_TAGS = 6
const MAX_TAG_CHARS = 120
const MAX_BODY = 20_000
const MAX_ATTACH = 16_000
const BODY_NOTE = '\n\n…（内容较长，已截断）'
const PARTIAL_NOTE = '\n\n…（内容较长，只读了前 400 行）'
const ATTACH_NOTE = '\n…（已截断）'
const READ_FALLBACK_LINES = 400

const TIMEOUT_SEARCH = 8_000
const TIMEOUT_MENTION_SEARCH = 2_500
const TIMEOUT_READ = 8_000
const TIMEOUT_MENTION_CONTENT = 4_500
const TIMEOUT_STATS = 8_000
const TIMEOUT_TREE = 8_000
const TREE_LIMIT = 200
const INTERNAL_FILES = ['.abstract.md', '.overview.md']
const GENERIC_HEADINGS = new Set([
  'summary',
  'overview',
  'abstract',
  'situation',
  'approach',
  'reflect',
  'background',
  'context',
])

/** @typedef {'memory' | 'resource' | 'skill'} EntryType */
/** @typedef {'all' | 'memory' | 'resource' | 'skill'} ScopeId */
/** @typedef {{ type: EntryType, uri: string, title: string, summary: string, score: number | null, category: string | null, tags: string[] }} Entry */
/** @typedef {{ id: string, type: EntryType, uri: string, title: string, summary: string, score: number | null, category: string | null, tags: string[] }} SavedEntry */
/** @typedef {import('../index').ViewBadge} ViewBadge */
/** @typedef {import('../index').ViewRow} ViewRow */
/** @typedef {import('../index').ListViewData} ListViewData */
/** @typedef {import('../index').FormViewData} FormViewData */
/** @typedef {import('../index').DetailViewData} DetailViewData */
/** @typedef {import('../index').MentionItem} MentionItem */
/** @typedef {{ key: string, value: string }} FrontmatterEntry */
/** @typedef {{ meta: FrontmatterEntry[], body: string }} SplitContent */
/** @typedef {'read' | 'query' | 'add' | 'edit' | 'del'} ActivityKind */
/** @typedef {{ id: string, kind: ActivityKind, source: 'tool' | 'auto', tool?: string, turn?: number, uri?: string, title?: string, label?: string, oldText?: string, newText?: string, content?: string, hits?: string[], commit?: string, from?: string, timeMs?: number }} ActivityItem */

/** @type {EntryType[]} */
const TYPES = ['memory', 'resource', 'skill']
/** @type {Record<EntryType, 'memories' | 'resources' | 'skills'>} */
const RESULT_KEYS = { memory: 'memories', resource: 'resources', skill: 'skills' }
/** @type {Record<EntryType, string>} */
const TYPE_LABELS = { memory: '记忆', resource: '资源', skill: '技能' }
/** @type {Record<EntryType, import('../index').ViewIcon>} */
const TYPE_ICONS = { memory: 'database', resource: 'file', skill: 'sparkles' }
/** @type {Record<ScopeId, EntryType[]>} */
const SCOPES = { all: [], memory: ['memory'], resource: ['resource'], skill: ['skill'] }
/** @type {Record<ScopeId, string>} */
const SCOPE_LABELS = { all: '全部', memory: '记忆', resource: '资源', skill: '技能' }
const CATEGORY_ORDER = [
  'preferences',
  'entities',
  'events',
  'cases',
  'patterns',
  'profile',
  'tools',
  'skills',
]
/** @type {Record<string, string>} */
const CATEGORY_LABELS = {
  profile: '画像',
  identity: '身份',
  preferences: '偏好',
  entities: '实体',
  events: '事件',
  experiences: '经验',
  trajectories: '轨迹',
  soul: '指令',
  patterns: '模式',
  cases: '案例',
  tools: '工具',
  skills: '技能',
}
/** @type {[string, string][]} */
const HOT_ORDER = [
  ['cold', '冷'],
  ['warm', '温'],
  ['hot', '热'],
]
/** @type {[string, string][]} */
const STALE_ORDER = [
  ['not_accessed_7d', '7 天未访问'],
  ['not_accessed_30d', '30 天未访问'],
]

// ---------- 小工具 ----------

/**
 * 当作对象用的值，否则 null。
 * @param {unknown} value
 * @returns {Record<string, unknown> | null}
 */
function rec(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : null
}

/**
 * 数字或数字字符串当作数字，其余 null。
 * @param {unknown} value
 * @returns {number | null}
 */
function num(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 非空字符串，否则 null。
 * @param {unknown} value
 * @returns {string | null}
 */
function text(value) {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * 超长截断，末尾换成 `…`，总长不超过 `max`。
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
function truncate(value, max) {
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

/**
 * 截断正文并附一句说明，总长不超过 `max`。
 * @param {string} value
 * @param {number} max
 * @param {string} note
 * @returns {string}
 */
function clipWithNote(value, max, note) {
  if (value.length <= max) return value
  return value.slice(0, Math.max(0, max - note.length)) + note
}

/**
 * 错误对象转成一句人话。
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  return error instanceof Error && error.message !== '' ? error.message : '查不到内容，稍后再试'
}

/**
 * 取 HTML 用文本里的第一行（去掉空行与 `#` 标题符号）。
 * @param {string} value
 * @returns {string}
 */
function firstLine(value) {
  for (const line of value.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed.replace(/^#+\s*/, '')
  }
  return ''
}

/**
 * 第一个非空行如果是 Markdown 一级标题（`# xxx`）就返回它，否则空串。
 * @param {string} body
 * @returns {string}
 */
function headingTitle(body) {
  for (const line of body.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    const match = /^#\s+(.+?)\s*#*$/.exec(trimmed)
    return match !== null && match[1] !== undefined && match[1].trim() !== ''
      ? match[1].trim()
      : ''
  }
  return ''
}

/**
 * 摘要除第一行以外的正文，压成一行。
 * @param {string} abstract
 * @returns {string}
 */
function summaryOf(abstract) {
  const lines = abstract.split('\n')
  let index = 0
  while (index < lines.length && (lines[index] ?? '').trim() === '') index++
  const rest = lines
    .slice(index + 1)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return truncate(rest, MAX_SUMMARY)
}

/**
 * uri 的最后一段（解码后），标题的兜底。
 * @param {string} uri
 * @returns {string}
 */
function uriTail(uri) {
  const parts = uri.split('/').filter((part) => part !== '')
  const tail = parts[parts.length - 1] ?? uri
  try {
    return decodeURIComponent(tail)
  } catch {
    return tail
  }
}

/**
 * tags 里的记忆类别（`memory_type=events`），没有就 null。
 * @param {string[]} tags
 * @returns {string | null}
 */
function categoryOf(tags) {
  for (const tag of tags) {
    if (tag.startsWith('memory_type=')) {
      const value = tag.slice('memory_type='.length)
      if (value !== '') return value
    }
  }
  return null
}

/**
 * 已知类别的中文名；不认识返回 null。
 * @param {string | null} category
 * @returns {string | null}
 */
function categoryLabel(category) {
  if (category === null) return null
  return CATEGORY_LABELS[category] ?? null
}

/**
 * 分数保留两位小数；null 原样返回。
 * @param {number | null} score
 * @returns {string | null}
 */
function scoreText(score) {
  return score === null ? null : score.toFixed(2)
}

/**
 * 文件名（去 `.md`），标题的兜底。
 * @param {string} uri
 * @returns {string}
 */
function filenameOf(uri) {
  return uriTail(uri).replace(/\.md$/i, '')
}

/**
 * 条目标题：记忆优先一级标题（跳过 Summary 这类通用标题），否则文件名；
 * 资源、技能优先摘要首行，否则文件名。
 * @param {EntryType} type
 * @param {string} uri
 * @param {string} abstract
 * @returns {string}
 */
function entryTitle(type, uri, abstract) {
  if (type === 'memory') {
    const heading = headingTitle(abstract)
    if (heading !== '' && !GENERIC_HEADINGS.has(heading.toLowerCase())) {
      return truncate(heading, MAX_TITLE)
    }
    return truncate(filenameOf(uri), MAX_TITLE)
  }
  const line = firstLine(abstract)
  return truncate(line !== '' ? line : filenameOf(uri), MAX_TITLE)
}

/**
 * 成功响应里的 result 解析成条目（memory → resource → skill 的顺序）。
 * @param {unknown} result
 * @returns {Entry[]}
 */
function parseFind(result) {
  const root = rec(result)
  if (!root) return []
  /** @type {Entry[]} */
  const entries = []
  for (const type of TYPES) {
    const list = root[RESULT_KEYS[type]]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const raw = rec(item)
      if (!raw) continue
      const uri = text(raw.uri)
      if (uri === null) continue
      if (type !== 'skill' && INTERNAL_FILES.includes(uriTail(uri).toLowerCase())) continue
      const abstract = text(raw.abstract) ?? ''
      const rawTags = Array.isArray(raw.tags) ? raw.tags : []
      const allTags = rawTags.filter((tag) => typeof tag === 'string' && tag !== '')
      /** @type {string[]} */
      const tags = allTags.slice(0, MAX_TAGS).map((tag) => truncate(tag, MAX_TAG_CHARS))
      entries.push({
        type,
        uri,
        title: entryTitle(type, uri, abstract),
        summary: summaryOf(abstract),
        score: num(raw.score),
        category: categoryOf(allTags),
        tags,
      })
    }
  }
  return entries
}

/**
 * 把条目压成要存进 storage 的短记录（带 r1…/ov1… 短 id）。
 * @param {Entry[]} entries
 * @param {string} prefix
 * @returns {SavedEntry[]}
 */
function compactEntries(entries, prefix) {
  return entries.map((entry, index) => ({
    id: `${prefix}${index + 1}`,
    type: entry.type,
    uri: entry.uri,
    title: entry.title,
    summary: entry.summary,
    score: entry.score,
    category: entry.category,
    tags: entry.tags,
  }))
}

/**
 * 把 storage 里的短记录还原成 SavedEntry；结构不对返回 null。
 * @param {unknown} value
 * @returns {SavedEntry | null}
 */
function savedEntryOf(value) {
  const raw = rec(value)
  if (!raw) return null
  const id = text(raw.id)
  const uri = text(raw.uri)
  const title = text(raw.title)
  const type = raw.type
  if (id === null || uri === null || title === null) return null
  if (type !== 'memory' && type !== 'resource' && type !== 'skill') return null
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag) => typeof tag === 'string')
    : []
  return {
    id,
    type,
    uri,
    title,
    summary: text(raw.summary) ?? '',
    score: num(raw.score),
    category: text(raw.category),
    tags,
  }
}

/**
 * 徽标：类型（记忆/资源/技能）+ 类别（事件等）。
 * @param {Entry | SavedEntry} entry
 * @returns {ViewBadge[]}
 */
function badgesFor(entry) {
  /** @type {ViewBadge[]} */
  const badges = [
    { text: TYPE_LABELS[entry.type], tone: entry.type === 'memory' ? 'info' : 'neutral' },
  ]
  if (entry.category !== null) {
    badges.push({
      text: categoryLabel(entry.category) ?? truncate(entry.category, 20),
      tone: 'neutral',
    })
  }
  return badges
}

/**
 * 列表行：标题、摘要副标题、徽标、图标、行末相似度；点一行打开 `memory` 详情。
 * @param {SavedEntry} entry
 * @returns {ViewRow}
 */
function rowOf(entry) {
  const score = scoreText(entry.score)
  /** @type {ViewRow} */
  const row = {
    id: entry.id,
    title: entry.title,
    icon: TYPE_ICONS[entry.type],
    badges: badgesFor(entry),
    actions: [
      {
        id: 'open',
        label: '详情',
        open: { view: 'memory', params: { id: entry.id } },
      },
    ],
  }
  if (entry.summary !== '') row.subtitle = entry.summary
  if (score !== null) row.end = score
  return row
}

/**
 * 直接给出 OpenViking 路径：去掉 `viking://`，用户目录 `user/<id>/` 缩写成 `~/`，其余从根 `/` 写起（解码中文）：
 * `~/memories/entities/工具/kettu.md`、`~/peers/cnb.cool-mlosun-self-obsidian/memories/…`、
 * `/resources/openviking/docs/zh/about.md`、`~/skills/daily-report/.abstract.md`。
 * @param {string} uri
 * @returns {string}
 */
function displayPath(uri) {
  const rest = uri.replace(/^viking:\/\//, '').replace(/^\/+/, '')
  const user = /^user\/[^/]+\/(.*)$/.exec(rest)
  const path = user && user[1] !== undefined ? `~/${user[1]}` : `/${rest}`
  if (path === '/') return '/'
  try {
    return path
      .split('/')
      .map((part) => decodeURIComponent(part))
      .join('/')
  } catch {
    return path
  }
}

/**
 * 技能名：`…/skills/<name>/…` 里的 `<name>`；没有就文件名。
 * @param {string} uri
 * @returns {string}
 */
function skillNameOf(uri) {
  const parts = uri.split('/').filter((part) => part !== '')
  const at = parts.indexOf('skills')
  const name = at >= 0 ? parts[at + 1] : undefined
  if (name !== undefined && name !== '') {
    try {
      return decodeURIComponent(name)
    } catch {
      return name
    }
  }
  return filenameOf(uri)
}

/**
 * `@` 菜单项的副标题：直接显示该条目在 OpenViking 里的相对路径（不翻译，和记忆树/Studio 里的路径一致）。
 * 技能只显示目录（`skills/<name>/`）。
 * @param {Entry} entry
 * @returns {string}
 */
function mentionSubtitleOf(entry) {
  const path = displayPath(entry.uri)
  const shown =
    entry.type === 'skill' && path.endsWith('/.abstract.md')
      ? `${path.slice(0, -'/.abstract.md'.length)}/`
      : path
  return truncate(shown, 300)
}

/**
 * `@` 搜索的条目。范围与记忆树根目录同一套三档：
 * `viking://~/memories` 只搜我的记忆（带 target_uri）；`viking://~/` 搜个人区（带 target_uri，含项目记忆/技能/私有资源）；
 * `viking://` 搜整个 OpenViking（不带 target_uri）。跳过目录摘要 `.abstract.md` / `.overview.md`（技能保留）；
 * 标题：记忆/资源用文件名（去 `.md`），技能用技能名。
 * @param {string} query
 * @param {ScopeRoot} scope
 * @returns {Promise<Entry[]>}
 */
async function mentionEntries(query, scope) {
  /** @type {{ query: string, limit: number, target_uri?: string }} */
  const body = { query, limit: MENTION_LIMIT }
  if (scope !== 'viking://') body.target_uri = scope
  const result = await request(FIND_PATH, {
    method: 'POST',
    body,
    timeoutMs: TIMEOUT_MENTION_SEARCH,
  })
  const root = rec(result)
  const listFor = (/** @type {string} */ key) => {
    const value = root ? root[key] : undefined
    return Array.isArray(value) ? value : []
  }
  /** @type {Entry[]} */
  const entries = []
  const addMemory = (/** @type {unknown} */ rawItem) => {
    const raw = rec(rawItem)
    if (!raw) return
    const uri = text(raw.uri)
    if (uri === null) return
    if (INTERNAL_FILES.includes(uriTail(uri).toLowerCase())) return
    const name = filenameOf(uri)
    if (name === '') return
    entries.push({
      type: 'memory',
      uri,
      title: truncate(name, MAX_TITLE),
      summary: '',
      score: num(raw.score),
      category: null,
      tags: [],
    })
  }
  for (const item of listFor('memories')) addMemory(item)
  if (scope !== 'viking://~/memories') {
    for (const item of listFor('resources')) {
      const raw = rec(item)
      if (!raw) continue
      const uri = text(raw.uri)
      if (uri === null) continue
      if (INTERNAL_FILES.includes(uriTail(uri).toLowerCase())) continue
      const name = filenameOf(uri)
      if (name === '') continue
      entries.push({
        type: 'resource',
        uri,
        title: truncate(name, MAX_TITLE),
        summary: '',
        score: num(raw.score),
        category: null,
        tags: [],
      })
    }
    for (const item of listFor('skills')) {
      const raw = rec(item)
      if (!raw) continue
      const uri = text(raw.uri)
      if (uri === null) continue
      entries.push({
        type: 'skill',
        uri,
        title: truncate(skillNameOf(uri), MAX_TITLE),
        summary: '',
        score: num(raw.score),
        category: null,
        tags: [],
      })
    }
  }
  return entries.sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, MENTION_LIMIT)
}

/**
 * `@` 菜单项：短 id `ov1`…、标题、副标题（范围对应的目录）、行末相似度。
 * @param {Entry[]} entries
 * @returns {MentionItem[]}
 */
function mentionItems(entries) {
  return entries.map((entry, index) => {
    const id = `ov${index + 1}`
    const score = scoreText(entry.score)
    /** @type {MentionItem} */
    const item = {
      id,
      title: entry.title,
      icon: TYPE_ICONS[entry.type],
      word: id,
      subtitle: mentionSubtitleOf(entry),
    }
    if (score !== null) item.end = score
    return item
  })
}
/**
 * 占比文字（四舍五入到整数；小于 1% 时显示 <1%，总量为 0 时显示 0%）。
 * @param {number} count
 * @param {number} total
 * @returns {string}
 */
function shareText(count, total) {
  const pct = total > 0 ? (count / total) * 100 : 0
  if (pct <= 0) return '0%'
  if (pct < 1) return '<1%'
  return `${Math.round(pct)}%`
}

/**
 * 统计响应 → 总览块：2×2 指标卡（总数 / 最老 / 7 天 / 30 天未访问）+ 分类环形图 + 冷热条形图。
 * 没有数据的分组直接省掉，不让空图占位。
 * @param {unknown} result
 * @returns {{ total: number, blocks: import('../index').PageBlock[] }}
 */
function overviewBlocks(result) {
  const root = rec(result)
  if (!root) throw new Error('OpenViking 返回的内容看不懂')
  const total = num(root.total_memories)
  if (total === null) throw new Error('OpenViking 返回的内容看不懂')

  /** @type {import('../index').StatsBlock['items']} */
  const metrics = [{ label: '记忆总数', value: total, icon: 'database' }]
  /** @type {import('../index').PageBlock[]} */
  const blocks = []

  const stale = rec(root.staleness)
  if (stale) {
    const oldest = num(stale.oldest_memory_age_days)
    if (oldest !== null) {
      metrics.push({ label: '最老记忆', value: oldest, unit: '天前', icon: 'calendar' })
    }
    for (const [key, label] of STALE_ORDER) {
      const count = num(stale[key])
      if (count === null) continue
      /** @type {import('../index').StatsBlock['items'][number]} */
      const item = {
        label,
        value: count,
        icon: 'clock',
        note: `占全部 ${shareText(count, total)}`,
      }
      if (total > 0) item.progress = { done: count, total }
      metrics.push(item)
    }
  }
  blocks.push({ type: 'stats', items: metrics })

  const categories = rec(root.by_category)
  if (categories) {
    /** @type {[string, number][]} */
    const entries = []
    const seen = new Set()
    for (const key of CATEGORY_ORDER) {
      seen.add(key)
      const count = num(categories[key])
      if (count !== null && count > 0) entries.push([key, count])
    }
    for (const [key, value] of Object.entries(categories)) {
      if (seen.has(key)) continue
      const count = num(value)
      if (count !== null && count > 0) entries.push([key, count])
    }
    if (entries.length > 0) {
      entries.sort((a, b) => b[1] - a[1])
      blocks.push({
        type: 'chart',
        chart: 'donut',
        title: '分类分布',
        labels: entries.map(([key]) => CATEGORY_LABELS[key] ?? key),
        series: [{ name: '记忆总数', values: entries.map(([, count]) => count) }],
      })
    }
  }

  const hotness = rec(root.hotness_distribution)
  if (hotness) {
    /** @type {[string, number][]} */
    const entries = []
    let hotTotal = 0
    for (const [key, label] of HOT_ORDER) {
      const count = num(hotness[key])
      if (count === null) continue
      entries.push([label, count])
      hotTotal += count
    }
    if (entries.length > 0 && hotTotal > 0) {
      blocks.push({
        type: 'chart',
        chart: 'bar',
        size: 'small',
        title: '冷热分布',
        labels: entries.map(([label]) => label),
        series: [{ name: '条数', values: entries.map(([, count]) => count) }],
      })
    }
  }

  return { total, blocks }
}
/**
 * 四个主页面顶部的切换按钮：活动 / 搜索 / 总览 / 记忆树；当前页那个是主按钮（激活态），其余描边。
 * @param {string} current
 * @returns {import('../index').PageBlock}
 */
function tabBlock(current) {
  /** @type {[string, string, import('../index').ViewIcon][]} */
  const tabs = [
    ['activity', '活动', 'clock'],
    ['search', '搜索', 'search'],
    ['overview', '总览', 'chart'],
    ['tree', '记忆树', 'folder'],
  ]
  return {
    type: 'buttons',
    actions: tabs.map(([view, label, icon]) => {
      /** @type {import('../index').ViewAction} */
      const action = { id: `tab-${view}`, label, icon, open: { view } }
      if (view === current) action.primary = true
      return action
    }),
  }
}

/**
 * 空状态块：标题 + 一句说明，可按场景补图标与下一步动作。
 * @param {string} title
 * @param {string} [description]
 * @param {{ icon?: import('../index').ViewIcon, actions?: import('../index').ViewAction[] }} [options]
 * @returns {import('../index').PageBlock}
 */
function emptyBlock(title, description, options) {
  /** @type {import('../index').EmptyBlock} */
  const block = { type: 'empty', title }
  if (description !== undefined) block.description = description
  if (options?.icon !== undefined) block.icon = options.icon
  if (options?.actions !== undefined) block.actions = options.actions
  return block
}

/**
 * 重试按钮：view.action 收到 retry 后调 views.refresh 重读当前页。
 * @returns {import('../index').ViewAction}
 */
function retryAction() {
  return { id: 'retry', label: '重试', icon: 'reload', primary: true }
}

/**
 * 列表块：有行就给 list 块，没行给空状态块。
 * @param {ViewRow[]} rows
 * @param {{ title: string, description?: string }} empty
 * @returns {import('../index').PageBlock}
 */
function listBlock(rows, empty) {
  if (rows.length === 0) return emptyBlock(empty.title, empty.description)
  return { type: 'list', rows }
}

/**
 * 搜索结果为空：给一个回搜索页的按钮。
 * @returns {import('../index').PageBlock}
 */
function noResultsBlock() {
  return emptyBlock('没找到相关记忆', '换个关键词或范围试试', {
    icon: 'search',
    actions: [{ id: 'search', label: '重新搜索', icon: 'search', primary: true, open: { view: 'search' } }],
  })
}

/**
 * 搜索页：顶部切换按钮 + 搜索表单（关键词必填 + 范围）。
 * @returns {import('../index').PageViewData}
 */
function formData() {
  return {
    blocks: [
      tabBlock('search'),
      {
        type: 'form',
        fields: [
          {
            type: 'text',
            key: 'q',
            label: '关键词',
            placeholder: '例如：Kettu 插件',
            required: true,
            maxLength: 200,
          },
          {
            type: 'choice',
            key: 'scope',
            label: '范围',
            options: [
              { value: 'all', label: '全部' },
              { value: 'memory', label: '记忆' },
              { value: 'resource', label: '资源' },
              { value: 'skill', label: '技能' },
            ],
            value: 'all',
          },
        ],
        submit: { id: 'search', label: '搜索', primary: true },
      },
    ],
  }
}
/**
 * @param {unknown} value
 * @returns {ScopeId}
 */
function normalizeScope(value) {
  return value === 'memory' || value === 'resource' || value === 'skill' ? value : 'all'
}

/**
 * 三个可选范围（记忆树根目录与 @ 引用范围共用）：`viking://` 整个、`viking://~/` 个人区、`viking://~/memories` 我的记忆。
 * @typedef {'viking://' | 'viking://~/' | 'viking://~/memories'} ScopeRoot
 */

/**
 * 设置里的记忆树根目录；不认识的值退回 `viking://~/memories`（我的记忆）。
 * @returns {Promise<ScopeRoot>}
 */
async function treeRootSetting() {
  const raw = await kettu.call('settings.get', 'treeRoot')
  return typeof raw === 'string' && SCOPE_ROOTS.includes(raw)
    ? /** @type {ScopeRoot} */ (raw)
    : MENTION_TARGET_URI
}

/**
 * 设置里的 @ 引用范围；不认识的值退回 `viking://~/memories`（我的记忆）。
 * @returns {Promise<ScopeRoot>}
 */
async function mentionScopeSetting() {
  const raw = await kettu.call('settings.get', 'mentionScope')
  return typeof raw === 'string' && SCOPE_ROOTS.includes(raw)
    ? /** @type {ScopeRoot} */ (raw)
    : MENTION_TARGET_URI
}

/**
 * 归一搜索词：把各种空白（含 Unicode 分隔符和 OV 也当空白的 \u0085）压成一个空格并去首尾。
 * @param {string} value
 * @returns {string}
 */
function normalizeQuery(value) {
  return value.replace(/[\s\u0085]+/g, ' ').trim()
}

/**
 * 带 HTTP 状态码的错误，供调用方区分（比如 400 当作空结果）。
 * @param {number} status
 * @param {string} message
 * @returns {Error}
 */
function statusError(status, message) {
  const failure = new Error(message)
  Object.assign(failure, { httpStatus: status })
  return failure
}

/**
 * @param {unknown} error
 * @returns {number | null}
 */
function errorStatus(error) {
  if (error === null || typeof error !== 'object') return null
  const value = /** @type {{ httpStatus?: unknown }} */ (error).httpStatus
  return typeof value === 'number' ? value : null
}

/**
 * frontmatter 的行（不含两侧 ---）压平成「键: 值」；嵌套用点号连接（generated_by.component）。
 * @param {string[]} lines
 * @returns {FrontmatterEntry[]}
 */
function parseFrontmatter(lines) {
  /** @type {FrontmatterEntry[]} */
  const flat = []
  /** @type {{ indent: number, key: string }[]} */
  const stack = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const match = /^(\s*)([^:#][^:]*?):(?:\s+(.*))?$/.exec(line)
    if (!match) {
      const last = flat[flat.length - 1]
      if (last !== undefined) {
        const item = trimmed.replace(/^-\s*/, '')
        last.value = last.value === '' ? item : `${last.value} ${item}`
      }
      continue
    }
    const indent = (match[1] ?? '').length
    const key = (match[2] ?? '').trim()
    const value = (match[3] ?? '').trim().replace(/^["']|["']$/g, '')
    while (stack.length > 0) {
      const top = stack[stack.length - 1]
      if (top !== undefined && indent <= top.indent) stack.pop()
      else break
    }
    const path = [...stack.map((item) => item.key), key].join('.')
    if (value === '') stack.push({ indent, key })
    flat.push({ key: path, value })
  }
  return flat.filter((item) => item.value !== '')
}

/**
 * 拆掉开头的 YAML frontmatter（`---` … `---`），元数据压平成条目，返回剩下的 Markdown 正文。
 * 没有闭合的 --- 就当没有 frontmatter，原样返回，免得吞掉正文。
 * @param {string} content
 * @returns {SplitContent}
 */
function splitFrontmatter(content) {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  if ((lines[0] ?? '').trim() !== '---') return { meta: [], body: content }
  let end = -1
  for (let index = 1; index < lines.length; index++) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) return { meta: [], body: content }
  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '')
  return { meta: parseFrontmatter(lines.slice(1, end)), body }
}

/**
 * 从 uri 看是哪类内容（记忆树里点进来的条目没有 context_type）。
 * @param {string} uri
 * @returns {EntryType}
 */
function typeFromUri(uri) {
  if (uri.includes('/memories/') || uri.endsWith('/memories')) return 'memory'
  if (uri.includes('/skills/') || uri.endsWith('/skills')) return 'skill'
  return 'resource'
}

/**
 * 从记忆目录路径看类别：…/memories/<category>/…；根目录文件如 profile.md 去掉 .md。
 * @param {string} uri
 * @returns {string | null}
 */
function categoryFromUri(uri) {
  const match = /\/memories\/([^/]+)\//.exec(`${uri}/`)
  if (!match) return null
  const name = (match[1] ?? '').replace(/\.md$/, '')
  return name !== '' ? name : null
}

/**
 * 目录条目的摘要压成一行（最多 200 字）。
 * @param {string} raw
 * @returns {string}
 */
function abstractText(raw) {
  return truncate(raw.replace(/\s+/g, ' ').trim(), MAX_SUMMARY)
}

const BUILTIN_ROOT_DIRS = new Set(['resources', 'system', 'user', 'agent'])
const BUILTIN_USER_DIRS = new Set(['memories', 'peers', 'privacy', 'resources', 'sessions', 'skills', 'temp', 'tools'])
const BUILTIN_PEER_DIRS = new Set(['memories', 'resources'])
const BUILTIN_AGENT_DIRS = new Set(['skills', 'tools'])
const BUILTIN_MEMORY_DIRS = new Set(['preferences', 'entities', 'events', 'cases', 'trajectories', 'experiences'])
const BUILTIN_MEMORY_FILES = new Set(['profile.md', 'identity.md', 'soul.md'])

/**
 * @param {string} name
 * @param {boolean} isDir
 * @returns {boolean}
 */
function builtinMemoryName(name, isDir) {
  return isDir ? BUILTIN_MEMORY_DIRS.has(name) : BUILTIN_MEMORY_FILES.has(name)
}

/**
 * `user/<id>` 下的相对路径是否属于 OpenViking 内置骨架（含 peer）。
 * @param {string[]} rel
 * @param {boolean} isDir
 * @returns {boolean}
 */
function builtinUserRelative(rel, isDir) {
  if (rel.length === 1) return isDir && BUILTIN_USER_DIRS.has(rel[0])
  if (rel[0] === 'peers') {
    if (rel.length === 3) return isDir && BUILTIN_PEER_DIRS.has(rel[2])
    if (rel.length === 4 && rel[2] === 'memories') return builtinMemoryName(rel[3], isDir)
    return false
  }
  if (rel[0] === 'memories' && rel.length === 2) return builtinMemoryName(rel[1], isDir)
  return false
}

/**
 * 是否是 OpenViking 内置目录 / 文件（按官方规范目录结构识别的固定名字，不标用户自建内容）。
 * @param {string} uri
 * @param {boolean} isDir
 * @returns {boolean}
 */
function builtinVikingOf(uri, isDir) {
  if (!uri.startsWith('viking://')) return false
  const parts = uri.slice('viking://'.length).split('/').filter((part) => part !== '')
  if (parts.length === 0) return false
  const name = uriTail(uri)
  if (parts.length === 1) return isDir && BUILTIN_ROOT_DIRS.has(name)
  if (parts[0] === '~') return builtinUserRelative(parts.slice(1), isDir)
  if (parts[0] === 'user') {
    if (parts.length < 3) return false
    return builtinUserRelative(parts.slice(2), isDir)
  }
  if (parts[0] === 'agent') return parts.length === 2 && isDir && BUILTIN_AGENT_DIRS.has(name)
  return false
}

/**
 * 文件大小：`512 B` / `2.8 KB` / `1.2 MB`。
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * 记忆树的一行：目录再进一层，文件点开详情。
 * @param {Record<string, unknown>} item
 * @param {number} index
 * @returns {Promise<ViewRow | null>}
 */
async function treeRow(item, index) {
  const uri = text(item.uri)
  if (uri === null) return null
  const isDir = item.isDir === true
  const summary = abstractText(text(item.abstract) ?? '')
  const params = await treeParams(uri)
  /** @type {ViewRow} */
  const row = {
    id: `t${index + 1}`,
    title: truncate(uriTail(uri), MAX_TITLE),
    icon: isDir ? 'folder' : 'file',
    actions: [
      {
        id: 'open',
        label: isDir ? '打开目录' : '查看',
        open: isDir ? { view: 'tree', params } : { view: 'memory', params },
      },
    ],
  }
  if (builtinVikingOf(uri, isDir)) row.badges = [{ text: '内置', tone: 'neutral' }]
  if (summary !== '') row.subtitle = summary
  const size = num(item.size)
  if (!isDir && size !== null && size >= 0) row.end = formatBytes(size)
  return row
}
/**
 * 记忆树顶栏路径：`['viking://', …最后 3 段]`，根是 `['viking://', '根目录']`。
 * @param {string} uri
 * @returns {string[]}
 */
function treeScope(uri) {
  const parts = uri.replace(/^viking:\/\//, '').split('/').filter((part) => part !== '')
  const tail = parts.slice(-3)
  return ['viking://', ...(tail.length > 0 ? tail : ['根目录'])].map((part) => truncate(part, 80))
}
/**
 * 目录/文件行的跳转参数：uri 不超过 Kettu 的 200 字参数上限就直接带 uri，太长就存短 id（`node`）。
 * @param {string} uri
 * @returns {Promise<Record<string, string>>}
 */
async function treeParams(uri) {
  if (uri.length <= PARAM_VALUE_MAX) return { uri }
  const id = await kettu.call('random.bytes', 4)
  await kettu.call('storage.set', `${TREE_REF_PREFIX}${id}`, uri)
  return { node: id }
}

/**
 * 清掉太旧的树短 id 映射，只留最近 300 条（每个 200 字以上的 uri 才占一条）。
 * @returns {Promise<void>}
 */
async function pruneTreeRefs() {
  const keys = (await kettu.call('storage.keys')).filter((key) => key.startsWith(TREE_REF_PREFIX))
  if (keys.length <= TREE_REF_KEEP) return
  for (const key of keys.slice(0, keys.length - TREE_REF_KEEP)) {
    await kettu.call('storage.delete', key)
  }
}

/**
 * 从视图参数解析 viking:// 地址：`params.uri` 或短 id `params.node`。
 * @param {Record<string, string>} params
 * @returns {Promise<string | null>}
 */
async function uriFromParams(params) {
  const uri = params.uri
  if (typeof uri === 'string' && uri.startsWith('viking://')) return uri
  const node = params.node
  if (typeof node === 'string' && /^[a-f0-9]{8}$/.test(node)) {
    const stored = await kettu.call('storage.get', `${TREE_REF_PREFIX}${node}`)
    if (typeof stored === 'string' && stored.startsWith('viking://')) return stored
  }
  return null
}

/**
 * 记忆树页：顶部切换按钮 + 目录列表。
 * @param {Record<string, string>} params
 * @returns {Promise<import('../index').PageViewData>}
 */
async function treeData(params) {
  const fromParams = await uriFromParams(params)
  if (fromParams === null && typeof params.node === 'string') {
    return {
      scope: treeScope('viking://'),
      blocks: [
        tabBlock('tree'),
        emptyBlock('这个目录记录已过期', '短 id 已清理，请重新打开记忆树根目录', {
          icon: 'folder',
          actions: [
            {
              id: 'tree-root',
              label: '回到记忆树根目录',
              icon: 'folder',
              primary: true,
              open: { view: 'tree' },
            },
          ],
        }),
      ],
    }
  }
  const uri = fromParams ?? (await treeRootSetting())
  try {
    const result = await request(
      `${FS_LS_PATH}?uri=${encodeURIComponent(uri)}&limit=${TREE_LIMIT}`,
      { timeoutMs: TIMEOUT_TREE },
    )
    const list = Array.isArray(result) ? result : []
    /** @type {ViewRow[]} */
    const rows = []
    for (const [index, raw] of list.entries()) {
      const item = rec(raw)
      if (!item) continue
      const row = await treeRow(item, index)
      if (row) rows.push(row)
    }
    await pruneTreeRefs()
    return {
      scope: treeScope(uri),
      blocks: [tabBlock('tree'), listBlock(rows, { title: '这个目录里没有内容' })],
    }
  } catch (error) {
    return {
      scope: treeScope(uri),
      blocks: [
        tabBlock('tree'),
        emptyBlock('查不到目录', errorMessage(error), {
          icon: 'alert',
          actions: [
            retryAction(),
            {
              id: 'tree-root',
              label: '回到记忆树根目录',
              icon: 'folder',
              open: { view: 'tree' },
            },
          ],
        }),
      ],
    }
  }
}
// ---------- 本会话活动：纯函数 ----------

/**
 * 工具名 → OpenViking 动作（read / search / edit / …）；不是 OpenViking 工具返回 null。
 * @param {string} title
 * @returns {string | null}
 */
function ovToolAction(title) {
  const match = /^(?:mcp__)?openviking(?:__|_)([a-z0-9_]+)$/i.exec(title.trim())
  return match !== null && match[1] !== undefined ? match[1].toLowerCase() : null
}

/**
 * 工具入参（JSON 文本）解析成对象；解析不了返回 null。
 * @param {unknown} input
 * @returns {Record<string, unknown> | null}
 */
function parseToolInput(input) {
  if (typeof input !== 'string' || input.trim() === '') return null
  try {
    return rec(JSON.parse(input))
  } catch {
    return null
  }
}

/**
 * 工具输出里提到的 viking:// 地址（去重，最多 20 条）。
 * @param {unknown} output
 * @returns {string[]}
 */
function outputUris(output) {
  if (typeof output !== 'string' || output === '') return []
  const found = output.match(/viking:\/\/[^\s)\]"'<>`]+/g) ?? []
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  for (const raw of found) {
    const uri = raw.replace(/[.,;:，。；：]+$/, '')
    if (seen.has(uri)) continue
    seen.add(uri)
    out.push(uri)
    if (out.length >= 20) break
  }
  return out
}

/**
 * 一次 OpenViking 工具调用 → 活动条目（没有可展示的内容返回空数组）。
 * @param {{ title?: unknown, input?: unknown, output?: unknown, status?: unknown }} call
 * @param {number} turn
 * @returns {ActivityItem[]}
 */
function toolActivityItems(call, turn) {
  const title = typeof call.title === 'string' ? call.title : ''
  const action = ovToolAction(title)
  if (action === null) return []
  if (call.status === 'failed' || call.status === 'cancelled') return []
  const tool = `openviking_${action}`
  const input = parseToolInput(call.input) ?? {}
  const output = typeof call.output === 'string' ? call.output : ''
  /** @type {ActivityItem[]} */
  const items = []
  /** @returns {string[]} */
  const urisOf = () => {
    const single = text(input.uri)
    if (single !== null) return [single]
    if (!Array.isArray(input.uris)) return []
    return input.uris.filter((value) => typeof value === 'string' && value !== '')
  }
  const base = { id: '', source: /** @type {'tool'} */ ('tool'), tool, turn }
  if (action === 'read') {
    for (const uri of urisOf()) {
      items.push({ ...base, kind: 'read', uri, title: truncate(filenameOf(uri), MAX_TITLE) })
    }
    return items
  }
  if (action === 'search' || action === 'grep') {
    const query = text(input.query) ?? text(input.pattern) ?? ''
    const verb = action === 'search' ? '搜索' : '全文搜索'
    items.push({ ...base, kind: 'query', label: `${verb}「${truncate(query, 40)}」`, hits: outputUris(output) })
    return items
  }
  if (action === 'glob') {
    const pattern = text(input.pattern) ?? ''
    items.push({ ...base, kind: 'query', label: `查找文件「${truncate(pattern, 40)}」`, hits: outputUris(output) })
    return items
  }
  if (action === 'list' || action === 'tree') {
    const uri = text(input.uri) ?? 'viking://'
    items.push({ ...base, kind: 'query', label: `列目录 ${truncate(displayPath(uri), 60)}`, uri, hits: outputUris(output) })
    return items
  }
  if (action === 'edit') {
    const uri = text(input.uri)
    if (uri === null) return []
    items.push({
      ...base,
      kind: 'edit',
      uri,
      title: truncate(filenameOf(uri), MAX_TITLE),
      oldText: truncate(typeof input.old_string === 'string' ? input.old_string : '', ACTIVITY_FIELD_MAX),
      newText: truncate(typeof input.new_string === 'string' ? input.new_string : '', ACTIVITY_FIELD_MAX),
    })
    return items
  }
  if (action === 'write') {
    const uri = text(input.uri)
    if (uri === null) return []
    const mode = text(input.mode) ?? ''
    items.push({
      ...base,
      kind: mode === 'create' ? 'add' : 'edit',
      uri,
      title: truncate(filenameOf(uri), MAX_TITLE),
      content: truncate(typeof input.content === 'string' ? input.content : '', ACTIVITY_FIELD_MAX),
    })
    return items
  }
  if (action === 'remember') {
    const messages = Array.isArray(input.messages) ? input.messages : []
    const texts = messages
      .map((message) => text(rec(message)?.content) ?? '')
      .filter((value) => value !== '')
    const label = truncate(firstLine(texts[0] ?? '') || '提交记忆', 60)
    items.push({ ...base, kind: 'add', label, content: truncate(texts.join('\n\n'), ACTIVITY_FIELD_MAX) })
    return items
  }
  if (action === 'forget' || action === 'forget_memory') {
    for (const uri of urisOf()) {
      items.push({ ...base, kind: 'del', uri, title: truncate(filenameOf(uri), MAX_TITLE) })
    }
    return items
  }
  return []
}

/**
 * 用本会话的用户发言片段当探针，去 OV 会话里找到它；没有用户文字时退回工具入参片段。
 * @param {import('../index').SessionTurn[]} turns
 * @returns {string[]}
 */
function sessionProbes(turns) {
  /** @type {string[]} */
  const probes = []
  /** @param {unknown} value */
  const add = (value) => {
    if (typeof value !== 'string') return
    const clean = value.replace(/\s+/g, ' ').trim()
    if (clean.length < 2) return
    const probe = clean.slice(0, 30)
    if (probe.length < 2 || probes.includes(probe)) return
    probes.push(probe)
  }
  /** @type {string[]} */
  const users = []
  for (const turn of turns) {
    if (turn !== undefined && typeof turn.user === 'string' && turn.user.trim() !== '') {
      users.push(turn.user)
    }
  }
  const indices = users.length <= 4 ? users.map((_, index) => index) : [0, Math.floor(users.length / 2), users.length - 1]
  for (const index of indices) {
    add(users[index])
    if (probes.length >= 4) break
  }
  if (probes.length > 0) return probes
  for (let i = turns.length - 1; i >= 0 && probes.length < 4; i--) {
    const turn = turns[i]
    const tools = turn !== undefined && Array.isArray(turn.tools) ? turn.tools : []
    for (let j = tools.length - 1; j >= 0 && probes.length < 4; j--) {
      add(tools[j]?.input)
    }
  }
  return probes
}

/**
 * 查询参数拼串（丢掉 undefined / null / 空串）。
 * @param {Record<string, string | number | undefined | null>} params
 * @returns {string}
 */
function queryString(params) {
  return Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')
}

/**
 * 本地时间 HH:MM。
 * @param {number} ms
 * @returns {string}
 */
function formatClock(ms) {
  const date = new Date(ms)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 本地时间 YYYY-MM-DD HH:MM。
 * @param {number} ms
 * @returns {string}
 */
function formatStamp(ms) {
  const date = new Date(ms)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day} ${formatClock(ms)}`
}

/**
 * 把文本包成 Markdown 代码块（围栏比正文里最长的反引号还长）。
 * @param {string} code
 * @param {string} language
 * @returns {string}
 */
function codeFence(code, language) {
  let longest = 2
  for (const run of code.matchAll(/`+/g)) longest = Math.max(longest, run[0].length)
  const fence = '`'.repeat(longest + 1)
  return `${fence}${language}\n${code}\n${fence}`
}

/**
 * 活动行：活动徽标放最前面（数组第一项）、不配图标；行末自动抽取给时间、工具调用给轮次。
 * @param {ActivityItem} item
 * @param {string} sessionId
 * @returns {ViewRow}
 */
function activityRowOf(item, sessionId) {
  const category = item.uri === undefined ? null : categoryFromUri(item.uri)
  const categoryText = category === null ? '' : ` · ${categoryLabel(category) ?? category}`
  const titleText = item.title ?? item.label ?? item.uri ?? '活动'
  let subtitle = ''
  if (item.source === 'auto') {
    subtitle = `会话提交后自动抽取${categoryText}`
  } else if (item.kind === 'query') {
    const parts = [item.tool ?? '']
    if (item.hits !== undefined && item.hits.length > 0) parts.push(`命中 ${item.hits.length} 条`)
    subtitle = parts.filter((part) => part !== '').join(' · ')
  } else {
    subtitle = `${item.tool ?? ''}${categoryText}`
  }
  /** @type {ViewRow} */
  const row = {
    id: item.id,
    title: truncate(titleText, 200),
    badges: [{ text: ACTIVITY_LABELS[item.kind], tone: ACTIVITY_TONES[item.kind] }],
    actions: [
      { id: 'open', label: '详情', open: { view: 'activity-detail', params: { s: sessionId, id: item.id } } },
    ],
  }
  if (subtitle !== '') row.subtitle = truncate(subtitle, 300)
  if (item.source === 'auto') {
    if (item.timeMs !== undefined) row.end = formatClock(item.timeMs)
  } else if (item.turn !== undefined) {
    row.end = `第 ${item.turn} 轮`
  }
  return row
}

/**
 * 把 storage 里的一条活动记录还原成 ActivityItem；结构不对返回 null。
 * @param {unknown} value
 * @returns {ActivityItem | null}
 */
function activityItemOf(value) {
  const raw = rec(value)
  if (!raw) return null
  const id = text(raw.id)
  const kind = raw.kind
  const source = raw.source
  if (id === null) return null
  if (kind !== 'read' && kind !== 'query' && kind !== 'add' && kind !== 'edit' && kind !== 'del') return null
  if (source !== 'tool' && source !== 'auto') return null
  /** @type {ActivityItem} */
  const item = { id, kind, source }
  if (typeof raw.tool === 'string') item.tool = raw.tool
  if (typeof raw.turn === 'number') item.turn = raw.turn
  if (typeof raw.uri === 'string') item.uri = raw.uri
  if (typeof raw.title === 'string') item.title = raw.title
  if (typeof raw.label === 'string') item.label = raw.label
  if (typeof raw.oldText === 'string') item.oldText = raw.oldText
  if (typeof raw.newText === 'string') item.newText = raw.newText
  if (typeof raw.content === 'string') item.content = raw.content
  if (Array.isArray(raw.hits)) item.hits = raw.hits.filter((hit) => typeof hit === 'string')
  if (typeof raw.commit === 'string') item.commit = raw.commit
  if (typeof raw.from === 'string') item.from = raw.from
  if (typeof raw.timeMs === 'number') item.timeMs = raw.timeMs
  return item
}

// ---------- 本会话活动：取数 ----------

/**
 * 读本会话的轮次（含工具调用），从最新的分页往旧的看，最多 ACTIVITY_MAX_PAGES 页。
 * @param {string} sessionId
 * @returns {Promise<import('../index').SessionTurn[]>}
 */
async function sessionTurns(sessionId) {
  /** @type {import('../index').SessionTurn[]} */
  const turns = []
  /** @type {number | undefined} */
  let before
  for (let page = 0; page < ACTIVITY_MAX_PAGES; page++) {
    /** @type {import('../index').SessionsReadOptions} */
    const options = {
      id: sessionId,
      limit: ACTIVITY_PAGE_TURNS,
      tools: true,
      toolOutput: ACTIVITY_TOOL_OUTPUT,
    }
    if (before !== undefined) options.before = before
    const got = await kettu.call('sessions.read', options)
    const list = Array.isArray(got.turns) ? got.turns : []
    turns.unshift(...list)
    if (got.moreBefore === null || got.moreBefore === undefined) break
    before = got.moreBefore
  }
  return turns
}

/**
 * 把轮次里的 OpenViking 工具调用变成活动条目（新到旧）。
 * @param {import('../index').SessionTurn[]} turns
 * @returns {ActivityItem[]}
 */
function toolActivityOf(turns) {
  /** @type {ActivityItem[]} */
  const items = []
  for (let i = turns.length - 1; i >= 0 && items.length < ACTIVITY_MAX_ROWS; i--) {
    const turn = turns[i]
    if (!turn) continue
    const tools = Array.isArray(turn.tools) ? turn.tools : []
    for (let j = tools.length - 1; j >= 0 && items.length < ACTIVITY_MAX_ROWS; j--) {
      const call = tools[j]
      if (!call) continue
      for (const item of toolActivityItems(call, turn.number)) {
        items.push(item)
        if (items.length >= ACTIVITY_MAX_ROWS) break
      }
    }
  }
  return items
}

/**
 * 用探针在近期的 OV 会话里找到当前 Kettu 会话对应的那个，顺带得到记忆根目录（结果缓存在 storage）。
 * @param {import('../index').SessionInfo} session
 * @param {import('../index').SessionTurn[]} turns
 * @returns {Promise<{ sid: string, memoriesRoot: string } | null>}
 */
async function matchOvSession(session, turns) {
  const probes = sessionProbes(turns)
  if (probes.length === 0) return null
  const cached = rec(await kettu.call('storage.get', ACTIVITY_MATCH_KEY))
  if (cached !== null && cached.sessionId === session.id) {
    const sid = text(cached.sid)
    const memoriesRoot = text(cached.memoriesRoot)
    if (sid !== null && memoriesRoot !== null) return { sid, memoriesRoot }
    const newestTurn = turns.length > 0 ? turns[turns.length - 1] : null
    const turnNumber = num(newestTurn?.number)
    const updatedAt = num(session.updatedAt)
    const seenAt = num(cached.at)
    if (
      cached.miss === true &&
      num(cached.turn) === turnNumber &&
      num(cached.updatedAt) === updatedAt &&
      seenAt !== null &&
      Date.now() - seenAt < ACTIVITY_MISS_TTL
    ) {
      return null
    }
  }
  const list = await request(SESSIONS_LIST_PATH, { timeoutMs: TIMEOUT_ACTIVITY })
  if (!Array.isArray(list)) return null
  const since = (typeof session.createdAt === 'number' ? session.createdAt : 0) - 300_000
  /** @type {{ sid: string, uri: string, at: number }[]} */
  const candidates = []
  for (const raw of list) {
    const item = rec(raw)
    if (!item) continue
    const sid = text(item.session_id)
    const uri = text(item.uri)
    const mod = text(item.mod_time)
    if (sid === null || uri === null || mod === null) continue
    const at = Date.parse(mod)
    if (Number.isFinite(at) && since > 0 && at < since) continue
    candidates.push({ sid, uri, at: Number.isFinite(at) ? at : 0 })
  }
  const target = typeof session.updatedAt === 'number' ? session.updatedAt : 0
  candidates.sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target))
  const deadline = Date.now() + ACTIVITY_BUDGET
  for (const candidate of candidates.slice(0, ACTIVITY_MAX_CANDIDATES)) {
    if (Date.now() > deadline) break
    const matched = await Promise.all(
      probes.map(async (probe) => {
        const result = await request(SESSIONS_HISTORY_PATH, {
          method: 'POST',
          body: { action: 'search', session: candidate.sid, query: probe, limit: 1 },
          timeoutMs: TIMEOUT_ACTIVITY,
        })
        const content = rec(result)?.text
        return typeof content === 'string' && /[1-9]\d* matching line/.test(content)
      }),
    )
    if (matched.some(Boolean)) {
      const root = candidate.uri.replace(/\/sessions\/[^/]+\/?$/, '')
      const found = { sid: candidate.sid, memoriesRoot: `${root}/memories` }
      await kettu.call('storage.set', ACTIVITY_MATCH_KEY, { sessionId: session.id, ...found })
      return found
    }
  }
  const newestTurn = turns.length > 0 ? turns[turns.length - 1] : null
  await kettu.call('storage.set', ACTIVITY_MATCH_KEY, {
    sessionId: session.id,
    miss: true,
    turn: num(newestTurn?.number),
    updatedAt: num(session.updatedAt),
    at: Date.now(),
  })
  return null
}

/**
 * 某会话提交后 OV 自动抽取的记忆变更（来自快照提交）。
 * 快照日志每次只取 100 条、最多翻 5 页（共 500 条），避开 Kettu 插件 256 KB 的响应上限；
 * 翻到早于会话创建的提交就停。
 * @param {{ sid: string, memoriesRoot: string }} ov
 * @param {number | undefined} sinceMs
 * @returns {Promise<ActivityItem[]>}
 */
async function autoActivityItems(ov, sinceMs) {
  const needle = `sessions/${ov.sid}`
  /** @type {Record<string, unknown>[]} */
  const commits = []
  const deadline = Date.now() + ACTIVITY_BUDGET
  for (let page = 0; page < ACTIVITY_LOG_PAGES && commits.length < ACTIVITY_MAX_COMMITS; page++) {
    if (Date.now() > deadline) break
    const log = await request(
      `${SNAPSHOT_LOG_PATH}?${queryString({
        paths: ov.memoriesRoot,
        limit: ACTIVITY_LOG_PAGE,
        offset: page * ACTIVITY_LOG_PAGE,
      })}`,
      { timeoutMs: TIMEOUT_SNAPSHOT },
    )
    if (!Array.isArray(log) || log.length === 0) break
    let reachedOlder = false
    for (const raw of log) {
      const commit = rec(raw)
      if (!commit) continue
      const seconds = num(rec(commit.committer)?.time_seconds)
      if (sinceMs !== undefined && seconds !== null && seconds * 1000 < sinceMs - 3_600_000) {
        reachedOlder = true
        break
      }
      const message = text(commit.message)
      if (message === null || !message.includes(needle)) continue
      commits.push(commit)
      if (commits.length >= ACTIVITY_MAX_COMMITS) break
    }
    if (reachedOlder || log.length < ACTIVITY_LOG_PAGE) break
  }
  /** @type {ActivityItem[]} */
  const items = []
  /**
   * @param {Record<string, unknown>} commit
   * @returns {Promise<ActivityItem[]>}
   */
  const changesOf = async (commit) => {
    const oid = text(commit.oid)
    if (oid === null) return []
    const parents = Array.isArray(commit.parents) ? commit.parents : []
    const from = parents.length > 0 ? text(parents[0]) ?? undefined : undefined
    const changed = await request(
      `${SNAPSHOT_DIFF_PATHS_PATH}?${queryString({ paths: ov.memoriesRoot, to: oid, from, limit: 100 })}`,
      { timeoutMs: TIMEOUT_SNAPSHOT },
    )
    const changes = rec(changed)?.changes
    if (!Array.isArray(changes)) return []
    const seconds = num(rec(commit.committer)?.time_seconds)
    const timeMs = seconds === null ? undefined : seconds * 1000
    /** @type {ActivityItem[]} */
    const batch = []
    for (const rawChange of changes) {
      const change = rec(rawChange)
      if (!change) continue
      const uri = text(change.uri)
      const type = text(change.change_type)
      if (uri === null || type === null) continue
      const kind = type === 'added' ? 'add' : type === 'modified' ? 'edit' : type === 'deleted' ? 'del' : null
      if (kind === null) continue
      batch.push({ id: '', kind, source: 'auto', uri, title: truncate(filenameOf(uri), MAX_TITLE), commit: oid, from, timeMs })
    }
    return batch
  }
  for (let i = 0; i < commits.length; i += ACTIVITY_DIFF_PARALLEL) {
    if (Date.now() > deadline) break
    const groups = await Promise.all(commits.slice(i, i + ACTIVITY_DIFF_PARALLEL).map(changesOf))
    for (const group of groups) {
      for (const item of group) {
        items.push(item)
        if (items.length >= ACTIVITY_MAX_ROWS) return items
      }
    }
  }
  return items
}

/**
 * 活动页（侧边面板唯一入口、默认页）：顶部切换按钮 + 当前会话的 OpenViking 查/读/增/改/删。
 * @param {import('../index').ViewContext | undefined} context
 * @returns {Promise<import('../index').PageViewData>}
 */
async function activityData(context) {
  const session = context?.session
  const sessionId = session?.id
  if (typeof sessionId !== 'string' || sessionId === '' || session === undefined) {
    await kettu.call('storage.delete', ACTIVITY_KEY)
    return {
      blocks: [
        tabBlock('activity'),
        emptyBlock('请在会话侧边栏里打开', '这个视图按当前会话显示 OpenViking 记忆的查、读、增、改、删', {
          icon: 'info',
          actions: [{ id: 'search', label: '去搜索记忆', icon: 'search', primary: true, open: { view: 'search' } }],
        }),
      ],
    }
  }
  /** @type {import('../index').SessionTurn[]} */
  let turns
  try {
    turns = await sessionTurns(sessionId)
  } catch (error) {
    await kettu.call('storage.delete', ACTIVITY_KEY)
    return {
      scope: ['本会话'],
      blocks: [
        tabBlock('activity'),
        emptyBlock('查不到本会话的活动', errorMessage(error), {
          icon: 'alert',
          actions: [retryAction()],
        }),
      ],
    }
  }
  const toolItems = toolActivityOf(turns)
  /** @type {ActivityItem[]} */
  let autoItems = []
  /** @type {string | null} */
  let ovError = null
  try {
    const ov = await matchOvSession(session, turns)
    if (ov !== null) autoItems = await autoActivityItems(ov, typeof session.createdAt === 'number' ? session.createdAt : undefined)
  } catch (error) {
    ovError = errorMessage(error)
  }
  const all = [...autoItems, ...toolItems].slice(0, ACTIVITY_MAX_ROWS)
  if (all.length === 0) {
    await kettu.call('storage.delete', ACTIVITY_KEY)
    return {
      scope: ['本会话'],
      blocks: [
        tabBlock('activity'),
        ovError !== null
          ? emptyBlock('查不到 OpenViking 活动', ovError, { icon: 'alert', actions: [retryAction()] })
          : emptyBlock('这个会话里还没有 OpenViking 活动', '让 agent 查或记记忆后，这里会出现', {
              icon: 'clock',
              actions: [{ id: 'search', label: '去搜索记忆', icon: 'search', open: { view: 'search' } }],
            }),
      ],
    }
  }
  all.forEach((item, index) => {
    item.id = `a${index + 1}`
  })
  await kettu.call('storage.set', ACTIVITY_KEY, { sessionId, items: all })
  /** @type {Record<ActivityKind, number>} */
  const counts = { read: 0, query: 0, add: 0, edit: 0, del: 0 }
  for (const item of all) counts[item.kind] += 1
  /** @type {ActivityKind[]} */
  const order = ['query', 'read', 'add', 'edit', 'del']
  const badges = order
    .filter((kind) => counts[kind] > 0)
    .map((kind) => ({
      text: `${ACTIVITY_LABELS[kind]} ${counts[kind]}`,
      tone: ACTIVITY_TONES[kind],
    }))
  return {
    scope: ['本会话'],
    blocks: [
      tabBlock('activity'),
      {
        type: 'heading',
        level: 2,
        icon: 'clock',
        text: '本会话活动',
        badges,
      },
      listBlock(all.map((item) => activityRowOf(item, sessionId)), { title: '这个会话里还没有 OpenViking 活动' }),
    ],
  }
}

/**
 * 活动详情：读过的正文、查询命中、编辑前后 diff、自动抽取的快照 diff。
 * 当前侧边栏会话（context.session.id，如果有）与 params.s 都必须和存下的条目属于同一个会话。
 * @param {Record<string, string>} params
 * @param {import('../index').ViewContext | undefined} context
 * @returns {Promise<DetailViewData>}
 */
async function activityDetailData(params, context) {
  const stored = rec(await kettu.call('storage.get', ACTIVITY_KEY))
  const sessionId = text(stored?.sessionId)
  const rawList = Array.isArray(stored?.items) ? stored.items : []
  const id = typeof params.id === 'string' ? params.id : ''
  /** @type {ActivityItem | null} */
  let item = null
  for (const raw of rawList) {
    const one = activityItemOf(raw)
    if (one !== null && one.id === id) {
      item = one
      break
    }
  }
  const stale = new Error('这条活动记录已过期，请重新打开本会话活动')
  if (item === null || sessionId === null) throw stale
  if (typeof params.s !== 'string' || params.s !== sessionId) throw stale
  const currentId = context?.session?.id
  if (typeof currentId === 'string' && currentId !== sessionId) throw stale
  let titleText = item.title ?? item.label ?? (item.uri === undefined ? '活动' : filenameOf(item.uri))
  /** @type {{ label: string, value: string, mono?: boolean }[]} */
  const fields = []
  if (item.tool !== undefined) fields.push({ label: '调用', value: item.tool, mono: true })
  if (item.turn !== undefined) fields.push({ label: '轮次', value: `第 ${item.turn} 轮` })
  if (item.source === 'auto') {
    fields.push({ label: '来源', value: '会话提交后自动抽取' })
    if (item.timeMs !== undefined) fields.push({ label: '时间', value: formatStamp(item.timeMs) })
  }
  if (item.uri !== undefined) fields.push({ label: 'URI', value: truncate(item.uri, 500), mono: true })
  if (item.commit !== undefined) fields.push({ label: '快照', value: item.commit.slice(0, 12), mono: true })
  let body = ''
  if (item.kind === 'read' && item.uri !== undefined) {
    try {
      const read = await readContent(item.uri, TIMEOUT_READ)
      if (read.text.includes('\u0000')) {
        body = '这个文件不是文本，读不了'
      } else {
        const split = splitFrontmatter(read.text)
        const heading = headingTitle(split.body)
        if (heading !== '') titleText = truncate(heading, 200)
        body = detailBody(split.body, read.partial)
      }
    } catch (error) {
      body = `读不到这条记忆的当前内容：${errorMessage(error)}`
    }
  } else if (item.kind === 'query') {
    /** @type {string[]} */
    const lines = []
    if (item.label !== undefined) lines.push(`**${item.label}**`)
    if (item.hits !== undefined && item.hits.length > 0) {
      lines.push('')
      for (const uri of item.hits) lines.push(`- \`${uri}\``)
    } else {
      lines.push('', '_没有解析到命中的条目_')
    }
    body = lines.join('\n')
  } else if (item.source === 'auto' && item.commit !== undefined && item.uri !== undefined) {
    try {
      const query = queryString({ path: item.uri, to: item.commit, from: item.from, raw: 'true' })
      const res = await request(`${SNAPSHOT_DIFF_PATH}?${query}`, { timeoutMs: TIMEOUT_SNAPSHOT })
      const diffText = text(rec(res)?.diff_text) ?? ''
      body = diffText === '' ? '_这次提交没有可显示的 diff_' : codeFence(truncate(diffText, SNAPSHOT_DIFF_MAX), 'diff')
    } catch (error) {
      body = `查不到这次变更的 diff：${errorMessage(error)}`
    }
  } else if (item.kind === 'edit' && item.oldText !== undefined && item.newText !== undefined) {
    const oldLines = item.oldText.split('\n').map((line) => `- ${line}`)
    const newLines = item.newText.split('\n').map((line) => `+ ${line}`)
    body = codeFence(['--- 修改前', '+++ 修改后', ...oldLines, ...newLines].join('\n'), 'diff')
  } else if (item.content !== undefined) {
    body = codeFence(item.content, 'text')
    if (item.tool === 'openviking_remember') {
      body += '\n\n_已提交后台抽取，最终写入以会话提交后的变更为准。_'
    }
  } else if (item.kind === 'del') {
    body = item.uri === undefined ? '已提交删除' : `已从 OpenViking 删除：\n\n\`${item.uri}\``
  }
  /** @type {DetailViewData} */
  const detail = {
    title: truncate(titleText, 200),
    badges: [{ text: ACTIVITY_LABELS[item.kind], tone: ACTIVITY_TONES[item.kind] }],
    fields,
    body,
  }
  if (item.uri !== undefined) detail.subtitle = truncate(item.uri, 300)
  return detail
}

// ---------- 取数 ----------

/**
 * 设置里的 OpenViking 地址（去掉尾斜杠）；静态校验 http/https。
 * @returns {Promise<string>}
 */
async function baseUrl() {
  const raw = await kettu.call('settings.get', 'url')
  const value = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : DEFAULT_URL
  if (!/^https?:\/\/\S+$/i.test(value)) {
    throw new Error('OpenViking 地址填得不对，请到插件设置里改')
  }
  return value.replace(/\/+$/, '')
}

/**
 * 调 OpenViking HTTP API：带 key、判状态码、解析 `{status:'ok', result}`。
 * 抛出的都是给用户看的一句话，不含 key 与响应体。
 * @param {string} path
 * @param {{ method?: string, body?: unknown, timeoutMs: number }} options
 * @returns {Promise<unknown>}
 */
async function request(path, options) {
  const base = await baseUrl()
  const key = await kettu.call('settings.secret', 'key')
  if (typeof key !== 'string' || key === '') {
    throw new Error('还没填 OpenViking API key，请到插件设置里改')
  }
  /** @type {import('../index').FetchInit} */
  const init = {
    method: options.method ?? 'GET',
    headers: {
      authorization: `Bearer ${key}`,
      accept: 'application/json',
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    timeoutMs: options.timeoutMs,
  }
  if (options.body !== undefined) init.body = JSON.stringify(options.body)
  let response
  try {
    response = await kettu.call('network.fetch', `${base}${path}`, init)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    if (/network\.custom|may reach|configured URL setting/i.test(reason)) {
      throw new Error('先在插件设置里填好并保存 OpenViking 地址（如 http://127.0.0.1:1933）')
    }
    if (/larger than \d+ KB/i.test(reason)) {
      throw statusError(413, '这条内容超过 256 KB 的读取上限，读不了')
    }
    throw new Error('连不上 OpenViking，检查地址和网络后重试')
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('OpenViking key 不对或没权限，请到插件设置里改')
  }
  if (response.status === 404) throw statusError(404, 'OpenViking 上没有这条内容')
  if (response.status < 200 || response.status >= 300) {
    throw statusError(response.status, `OpenViking 返回 HTTP ${response.status}，稍后再试`)
  }
  let data
  try {
    data = JSON.parse(response.body)
  } catch {
    throw new Error('OpenViking 返回的内容看不懂')
  }
  const root = rec(data)
  if (!root || root.status !== 'ok' || root.result === undefined) {
    throw new Error('OpenViking 返回的内容看不懂')
  }
  return root.result
}

/**
 * 搜 OpenViking；`types` 为空表示全部类型。
 * @param {string} query
 * @param {EntryType[]} types
 * @param {number} limit
 * @param {number} timeoutMs
 * @returns {Promise<Entry[]>}
 */
async function findEntries(query, types, limit, timeoutMs) {
  /** @type {{ query: string, limit: number, context_type?: string[] }} */
  const body = { query, limit }
  if (types.length > 0) body.context_type = types
  return parseFind(await request(FIND_PATH, { method: 'POST', body, timeoutMs }))
}

/**
 * 读一条内容的全文（Markdown）。整篇超过 Kettu 的 256 KB 响应上限时，退回只读前 400 行并标记 partial。
 * @param {string} uri
 * @param {number} timeoutMs
 * @returns {Promise<{ text: string, partial: boolean }>}
 */
async function readContent(uri, timeoutMs) {
  const read = async (/** @type {string} */ query) => {
    const result = await request(`${READ_PATH}?uri=${encodeURIComponent(uri)}${query}`, {
      timeoutMs,
    })
    if (typeof result !== 'string') throw new Error('OpenViking 返回的内容看不懂')
    return result
  }
  try {
    return { text: await read(''), partial: false }
  } catch (error) {
    if (errorStatus(error) !== 413) throw error
    return { text: await read(`&limit=${READ_FALLBACK_LINES}`), partial: true }
  }
}

/**
 * 详情正文：超过 2 万字截断并注明；只读了前 400 行时也注明。
 * @param {string} text
 * @param {boolean} partial
 * @returns {string}
 */
function detailBody(text, partial) {
  if (!partial) return clipWithNote(text, MAX_BODY, BODY_NOTE)
  const room = Math.max(0, MAX_BODY - PARTIAL_NOTE.length)
  const cut = text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text
  return `${cut}${PARTIAL_NOTE}`
}

/** 上一次设过的 status 行文案，用来去重。 */
const lastStatus = { text: /** @type {string | null} */ (null) }

/**
 * @param {string} line
 * @returns {Promise<void>}
 */
async function reportStatus(line) {
  if (line === lastStatus.text) return
  lastStatus.text = line
  try {
    await kettu.call('status.set', line)
  } catch {
    lastStatus.text = null
  }
}

// ---------- 各视图的数据 ----------

/**
 * 搜索结果页：顶部切换按钮 + 结果列表。
 * @param {Record<string, string>} params
 * @returns {Promise<import('../index').PageViewData>}
 */
async function resultsData(params) {
  const rawQ = params.q
  const q = normalizeQuery(typeof rawQ === 'string' ? rawQ : '')
  if (q === '') {
    return {
      blocks: [
        tabBlock('search'),
        emptyBlock('先输入关键词', '在搜索表单里填关键词再提交', {
          icon: 'search',
          actions: [{ id: 'search', label: '去搜索', icon: 'search', primary: true, open: { view: 'search' } }],
        }),
      ],
    }
  }
  const scope = normalizeScope(params.scope)
  try {
    const entries = await findEntries(q, SCOPES[scope], RESULT_LIMIT, TIMEOUT_SEARCH)
    const saved = compactEntries(entries.slice(0, RESULT_LIMIT), 'r')
    await kettu.call('storage.set', RESULTS_KEY, saved)
    return {
      scope: [`搜索「${truncate(q, 30)}」`, SCOPE_LABELS[scope]],
      blocks: [
        tabBlock('search'),
        saved.length === 0 ? noResultsBlock() : listBlock(saved.map(rowOf), { title: '没找到相关记忆' }),
      ],
    }
  } catch (error) {
    if (errorStatus(error) === 400) {
      return {
        blocks: [tabBlock('search'), noResultsBlock()],
      }
    }
    return {
      blocks: [
        tabBlock('search'),
        emptyBlock('查不到结果', errorMessage(error), {
          icon: 'alert',
          actions: [retryAction()],
        }),
      ],
    }
  }
}

/**
 * 记忆详情视图：`params.id` 是搜索结果里的短 id（r1…），`params.uri` / `params.node` 是记忆树点进来的地址。
 * 读全文后把开头的 YAML frontmatter 拆出来列成字段，正文只留 Markdown；二进制文件拒绝展示。
 * @param {Record<string, string>} params
 * @returns {Promise<DetailViewData>}
 */
async function memoryData(params) {
  const uriParam = await uriFromParams(params)
  if (uriParam === null && typeof params.node === 'string') {
    throw new Error('这个文件的记录已过期，请重新打开记忆树')
  }
  /** @type {SavedEntry | null} */
  let entry = null
  if (uriParam !== null) {
    entry = {
      id: uriParam,
      type: typeFromUri(uriParam),
      uri: uriParam,
      title: '',
      summary: '',
      score: null,
      category: categoryFromUri(uriParam),
      tags: [],
    }
  } else {
    const id = typeof params.id === 'string' ? params.id : ''
    const stored = await kettu.call('storage.get', RESULTS_KEY)
    const saved = Array.isArray(stored) ? stored.map(savedEntryOf) : []
    entry = saved.find((item) => item !== null && item.id === id) ?? null
    if (entry === null) throw new Error('这条结果已过期，请重新搜索')
  }
  const read = await readContent(entry.uri, TIMEOUT_READ)
  if (read.text.includes('\u0000')) throw new Error('这个文件不是文本，读不了')
  const split = splitFrontmatter(read.text)
  if (entry.title === '') {
    const heading = headingTitle(split.body)
    const name = uriTail(entry.uri).replace(/\.md$/i, '')
    entry.title = truncate(heading !== '' ? heading : name, MAX_TITLE)
  }
  const label = categoryLabel(entry.category)
  const score = scoreText(entry.score)
  /** @type {{ label: string, value: string, mono?: boolean }[]} */
  const fields = [{ label: '类型', value: TYPE_LABELS[entry.type] }]
  if (entry.category !== null) {
    fields.push({
      label: '分类',
      value: label !== null ? `${label}（${entry.category}）` : truncate(entry.category, 40),
    })
  }
  if (score !== null) fields.push({ label: '相似度', value: score })
  fields.push({ label: 'URI', value: truncate(entry.uri, 500), mono: true })
  if (entry.tags.length > 0) {
    fields.push({ label: 'tags', value: truncate(entry.tags.join(' '), 500) })
  }
  for (const item of split.meta.slice(0, 20)) {
    fields.push({ label: truncate(item.key, 60), value: truncate(item.value, 500) })
  }
  return {
    title: truncate(entry.title, 200),
    subtitle: truncate(entry.uri, 300),
    badges: badgesFor(entry),
    fields,
    body: detailBody(split.body, read.partial),
  }
}

/**
 * 最近一次取到的总览统计与在途请求：内存热缓存 + 本地持久缓存（重启后先显旧值再刷新）。
 * @type {{ at: number, result: Record<string, unknown> } | null}
 */
let statsCache = null
/** @type {Promise<Record<string, unknown>> | null} */
let statsPending = null

/**
 * 调 `/stats/memories`，合并并发请求并写入缓存（落 storage 供下次启动先显示旧值）。
 * @returns {Promise<Record<string, unknown>>}
 */
function fetchOverviewStats() {
  if (statsPending !== null) return statsPending
  statsPending = request(STATS_PATH, { timeoutMs: TIMEOUT_STATS })
    .then(async (raw) => {
      const result = rec(raw)
      if (result === null) throw new Error('OpenViking 返回的内容看不懂')
      statsCache = { at: Date.now(), result }
      try {
        await kettu.call('storage.set', STATS_CACHE_KEY, statsCache)
      } catch {
        // 缓存写失败不影响本次显示
      }
      return result
    })
    .finally(() => {
      statsPending = null
    })
  return statsPending
}

/**
 * 读缓存（内存没有就读 storage 的旧值）；过期数据先显示，后台刷新到新结果再 views.refresh。
 * @returns {Promise<{ total: number, blocks: import('../index').PageBlock[] }>}
 */
async function overviewStats() {
  if (statsCache === null) {
    try {
      const stored = rec(await kettu.call('storage.get', STATS_CACHE_KEY))
      const result = rec(stored?.result)
      const at = num(stored?.at)
      if (result !== null && at !== null) statsCache = { at, result }
    } catch {
      // 读不到缓存就当没有
    }
  }
  const now = Date.now()
  if (statsCache !== null && now - statsCache.at < STATS_CACHE_TTL) {
    return overviewBlocks(statsCache.result)
  }
  if (statsCache !== null) {
    const oldResult = statsCache.result
    const stats = overviewBlocks(oldResult)
    if (statsPending === null) {
      fetchOverviewStats()
        .then((result) => {
          if (JSON.stringify(result) !== JSON.stringify(oldResult)) {
            return kettu.call('views.refresh', { view: 'overview', params: {} })
          }
          return undefined
        })
        .catch(() => {})
    }
    return stats
  }
  return overviewBlocks(await fetchOverviewStats())
}

/**
 * 记忆总览页：顶部切换按钮 + 指标卡 + 原生图表。
 * @returns {Promise<import('../index').PageViewData>}
 */
async function overviewData() {
  try {
    const stats = await overviewStats()
    await reportStatus(`记忆 ${stats.total} 条`)
    return {
      scope: ['记忆总览'],
      blocks: [tabBlock('overview'), ...stats.blocks],
    }
  } catch (error) {
    return {
      scope: ['记忆总览'],
      blocks: [
        tabBlock('overview'),
        emptyBlock('查不到总览', errorMessage(error), {
          icon: 'alert',
          actions: [retryAction()],
        }),
      ],
    }
  }
}
// ---------- @ 提及 ----------

/**
 * 清掉旧的 mention:* 键，把这次的条目按 ov1… 存起来（只存短 id 到 uri 的映射）。
 * @param {Entry[]} entries
 * @returns {Promise<void>}
 */
async function saveMentions(entries) {
  const keys = await kettu.call('storage.keys')
  for (const key of keys) {
    if (key.startsWith(MENTION_PREFIX)) await kettu.call('storage.delete', key)
  }
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    if (!entry) continue
    await kettu.call('storage.set', `${MENTION_PREFIX}ov${index + 1}`, {
      type: entry.type,
      uri: entry.uri,
      title: entry.title,
    })
  }
}

/**
 * @param {string} item
 * @returns {Promise<{ title: string, uri: string } | null>}
 */
async function savedMention(item) {
  if (!/^ov\d+$/.test(item)) return null
  const raw = await kettu.call('storage.get', MENTION_PREFIX + item)
  const root = rec(raw)
  if (!root) return null
  const uri = text(root.uri)
  const title = text(root.title)
  if (uri === null || title === null) return null
  return { title, uri }
}

// ---------- 事件接线 ----------

kettu.on('view.data', async ({ view, params, context }) => {
  if (view === 'search') return formData()
  if (view === 'results') return resultsData(params)
  if (view === 'tree') return treeData(params)
  if (view === 'memory') return memoryData(params)
  if (view === 'overview') return overviewData()
  if (view === 'activity') return activityData(context)
  if (view === 'activity-detail') return activityDetailData(params, context)
  return undefined
})

kettu.on('view.action', async ({ view, params, action, values }) => {
  if (action === 'retry') {
    await kettu.call('views.refresh', { view, params })
    return undefined
  }
  /** @type {import('../index').ViewActionResult} */
  let out
  if (action === 'overview') out = { open: { view: 'overview' } }
  else if (action === 'tree') out = { open: { view: 'tree', params: { uri: await treeRootSetting() } } }
  else if (action !== 'search') out = { error: `没有这个动作 ${action}` }
  else {
    const rawQ = values?.q
    const q = normalizeQuery(typeof rawQ === 'string' ? rawQ : '')
    out =
      q === ''
        ? { error: '先输入关键词' }
        : {
            open: {
              view: 'results',
              params: { q: truncate(q, 200), scope: normalizeScope(values?.scope) },
            },
          }
  }
  return out
})

/** 最近一次 @ 搜索的序号：迟到的旧回答不覆盖 storage 里的 `mention:*` 映射。 */
let mentionSeq = 0

kettu.on('mention.search', async ({ source, query }) => {
  if (source !== 'memories') return { items: [] }
  const q = normalizeQuery(query)
  if (q === '') return { items: [] }
  const seq = ++mentionSeq
  let entries
  try {
    entries = await mentionEntries(q, await mentionScopeSetting())
  } catch (error) {
    // OV 把某些空白词当空搜索词返回 400：当作没搜到，不抛错也不写错误日志
    if (errorStatus(error) === 400) return { items: [] }
    throw error
  }
  if (seq === mentionSeq) await saveMentions(entries)
  return { items: mentionItems(entries) }
})

kettu.on('mention.content', async ({ source, item }) => {
  if (source !== 'memories') throw new Error('没有这个来源')
  const entry = await savedMention(item)
  if (!entry) throw new Error('这条记忆已过期，请重新 @ 搜索')
  const read = await readContent(entry.uri, TIMEOUT_MENTION_CONTENT)
  const text = read.partial ? `${read.text}\n…（只读了前 ${READ_FALLBACK_LINES} 行）` : read.text
  return { title: entry.title, text: clipWithNote(text, MAX_ATTACH, ATTACH_NOTE) }
})

exports.__internals = {
  tabBlock,
  ovToolAction,
  parseToolInput,
  outputUris,
  toolActivityItems,
  sessionProbes,
  queryString,
  formatClock,
  formatStamp,
  codeFence,
  activityRowOf,
  activityItemOf,
  toolActivityOf,
  parseFind,
  compactEntries,
  rowOf,
  mentionEntries,
  mentionItems,
  mentionSubtitleOf,
  displayPath,
  skillNameOf,
  overviewBlocks,
  shareText,
  builtinVikingOf,
  treeRow,
  treeScope,
  treeParams,
  uriFromParams,
  categoryLabel,
  scoreText,
  truncate,
  normalizeQuery,
  headingTitle,
  splitFrontmatter,
  typeFromUri,
  categoryFromUri,
  formatBytes,
}
