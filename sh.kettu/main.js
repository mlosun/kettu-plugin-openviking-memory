// @ts-check
/// <reference path="../index.d.ts" />

// OpenViking 记忆插件：只读搜索 / 浏览 OpenViking 记忆，并在输入框 @ 提及里搜记忆附给 agent。
// 沙盒里只有全局 `kettu`；上半是纯函数（测试直接调），下半是取数与事件接线。

const DEFAULT_URL = 'http://127.0.0.1:1933'
const FIND_PATH = '/api/v1/search/find'
const READ_PATH = '/api/v1/content/read'
const STATS_PATH = '/api/v1/stats/memories'
const FS_LS_PATH = '/api/v1/fs/ls'
const MENTION_TARGET_URI = 'viking://~/memories'
const SCOPE_ROOTS = ['viking://', 'viking://~/', 'viking://~/memories']
const TREE_REF_PREFIX = 'tree:'
const TREE_REF_KEEP = 100
const PARAM_VALUE_MAX = 200
const RESULTS_KEY = 'results'
const MENTION_PREFIX = 'mention:'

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
const BAR_WIDTH = 10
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
  ['not_accessed_7d', '超过 7 天'],
  ['not_accessed_30d', '超过 30 天'],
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
 * 十格条形（█ 已占、░ 未占）+ 占比文字；`total` 为 0 时全空。
 * @param {number} count
 * @param {number} total
 * @returns {{ bar: string, text: string }}
 */
function shareBar(count, total) {
  const pct = total > 0 ? (count / total) * 100 : 0
  const filled = total > 0 && count > 0 ? Math.max(1, Math.min(BAR_WIDTH, Math.round(pct / 10))) : 0
  const bar = `${'█'.repeat(filled)}${'░'.repeat(BAR_WIDTH - filled)}`
  const text = pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`
  return { bar, text }
}

/**
 * 统计响应 → 总览行：顶层指标 / 分组行（带图标）/ 缩进子项（树形连接符 + 计数徽标 + 行末条形图，单行）。
 * @param {unknown} result
 * @returns {{ total: number, rows: ViewRow[] }}
 */
function overviewRows(result) {
  const root = rec(result)
  if (!root) throw new Error('OpenViking 返回的内容看不懂')
  const total = num(root.total_memories)
  if (total === null) throw new Error('OpenViking 返回的内容看不懂')
  /** @type {ViewRow[]} */
  const rows = [{ id: 'total', title: '记忆总数', end: String(total), icon: 'database' }]
  let seq = 0
  /**
   * @param {Partial<ViewRow> & { title: string }} row
   */
  const push = (row) => {
    seq += 1
    rows.push({ id: `o${seq}`, ...row })
  }
  /**
   * 缩进子项：`　　├ 事件`，计数放徽标，行末是十格条形图 + 右对齐百分比。
   * @param {string} label
   * @param {number} count
   * @param {number} sum
   * @param {boolean} last
   */
  const child = (label, count, sum, last) => {
    const share = shareBar(count, sum)
    push({
      title: `\u3000\u3000${last ? '└' : '├'} ${label}`,
      badges: [{ text: String(count), tone: 'neutral' }],
      end: `${share.bar} ${share.text.padStart(4, ' ')}`,
    })
  }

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
      push({ title: '分类分布', icon: 'tag' })
      entries.forEach(([key, count], index) => {
        child(CATEGORY_LABELS[key] ?? key, count, total, index === entries.length - 1)
      })
    }
  }

  const hotness = rec(root.hotness_distribution)
  if (hotness) {
    let hotTotal = 0
    for (const [key] of HOT_ORDER) hotTotal += num(hotness[key]) ?? 0
    if (hotTotal <= 0) hotTotal = total
    /** @type {[string, number][]} */
    const entries = []
    for (const [key, label] of HOT_ORDER) {
      const count = num(hotness[key])
      if (count !== null) entries.push([label, count])
    }
    if (entries.length > 0) {
      push({ title: '冷热分布', icon: 'chart' })
      entries.forEach(([label, count], index) => {
        child(label, count, hotTotal, index === entries.length - 1)
      })
    }
  }

  const stale = rec(root.staleness)
  if (stale) {
    /** @type {[string, number][]} */
    const entries = []
    for (const [key, label] of STALE_ORDER) {
      const count = num(stale[key])
      if (count !== null) entries.push([label, count])
    }
    if (entries.length > 0) {
      push({ title: '长期未访问', icon: 'clock' })
      entries.forEach(([label, count], index) => {
        child(label, count, total, index === entries.length - 1)
      })
    }
    const oldest = num(stale.oldest_memory_age_days)
    if (oldest !== null) {
      push({ title: '最老记忆', end: `${oldest} 天前`, icon: 'calendar' })
    }
  }

  return { total, rows }
}
/**
 * 搜索表单：关键词（必填）+ 范围；底部按钮「总览」「记忆树」。
 * @returns {FormViewData}
 */
function formData() {
  return {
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
    actions: [
      { id: 'overview', label: '总览', icon: 'chart' },
      { id: 'tree', label: '记忆树', icon: 'folder' },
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
 * 记忆树视图：从 `viking://` 根逐层浏览 OpenViking 虚拟文件系统。
 * @param {Record<string, string>} params
 * @returns {Promise<ListViewData>}
 */
async function treeData(params) {
  const fromParams = await uriFromParams(params)
  if (fromParams === null && typeof params.node === 'string') {
    return {
      scope: treeScope('viking://'),
      rows: [],
      empty: { title: '这个目录记录已过期', description: '请重新打开记忆树' },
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
    return { scope: treeScope(uri), rows, empty: { title: '这个目录里没有内容' } }
  } catch (error) {
    return {
      scope: treeScope(uri),
      rows: [],
      empty: { title: '查不到目录', description: errorMessage(error) },
    }
  }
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
 * 搜索结果视图。
 * @param {Record<string, string>} params
 * @returns {Promise<ListViewData>}
 */
async function resultsData(params) {
  const rawQ = params.q
  const q = normalizeQuery(typeof rawQ === 'string' ? rawQ : '')
  if (q === '') {
    return {
      rows: [],
      empty: { title: '先输入关键词', description: '在搜索表单里填关键词再提交' },
    }
  }
  const scope = normalizeScope(params.scope)
  try {
    const entries = await findEntries(q, SCOPES[scope], RESULT_LIMIT, TIMEOUT_SEARCH)
    const saved = compactEntries(entries.slice(0, RESULT_LIMIT), 'r')
    await kettu.call('storage.set', RESULTS_KEY, saved)
    return {
      scope: [`搜索「${truncate(q, 30)}」`, SCOPE_LABELS[scope]],
      rows: saved.map(rowOf),
      empty: { title: '没找到相关记忆', description: '换个关键词或范围试试' },
    }
  } catch (error) {
    if (errorStatus(error) === 400) {
      return {
        rows: [],
        empty: { title: '没找到相关记忆', description: '换个关键词或范围试试' },
      }
    }
    return {
      rows: [],
      empty: { title: '查不到结果', description: errorMessage(error) },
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
 * 记忆总览视图：层级列表（顶层 / 分组行 / 树形缩进子项），子项计数在徽标、条形图 + 百分比在行末。
 * @returns {Promise<ListViewData>}
 */
async function overviewData() {
  try {
    const stats = overviewRows(await request(STATS_PATH, { timeoutMs: TIMEOUT_STATS }))
    await reportStatus(`记忆 ${stats.total} 条`)
    return { scope: ['记忆总览'], rows: stats.rows, empty: { title: '没有总览数据' } }
  } catch (error) {
    return {
      scope: ['记忆总览'],
      rows: [],
      empty: { title: '查不到总览', description: errorMessage(error) },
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

kettu.on('view.data', async ({ view, params }) => {
  if (view === 'search') return formData()
  if (view === 'results') return resultsData(params)
  if (view === 'tree') return treeData(params)
  if (view === 'memory') return memoryData(params)
  if (view === 'overview') return overviewData()
  return undefined
})

kettu.on('view.action', async ({ action, values }) => {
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
  parseFind,
  compactEntries,
  rowOf,
  mentionEntries,
  mentionItems,
  mentionSubtitleOf,
  displayPath,
  skillNameOf,
  overviewRows,
  shareBar,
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
