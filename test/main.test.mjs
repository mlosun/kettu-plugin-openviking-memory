import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function loadPlugin({ key = 'ov_key_test', url = 'http://127.0.0.1:1933', treeRoot = 'viking://~/memories', mentionScope = 'viking://~/memories', fetch = null, turns = [] } = {}) {
  const listeners = {}
  const calls = []
  const state = { storage: new Map(), status: [], key, url, treeRoot, mentionScope, fetch, turns }
  globalThis.kettu = {
    call: async (name, ...args) => {
      calls.push([name, ...args])
      if (name === 'storage.get') return state.storage.has(args[0]) ? state.storage.get(args[0]) : null
      if (name === 'storage.set') {
        state.storage.set(args[0], args[1])
        return null
      }
      if (name === 'storage.delete') {
        state.storage.delete(args[0])
        return null
      }
      if (name === 'storage.keys') return [...state.storage.keys()].sort()
      if (name === 'settings.get') {
        if (args[0] === 'url') return state.url
        if (args[0] === 'treeRoot') return state.treeRoot
        if (args[0] === 'mentionScope') return state.mentionScope
        return null
      }
      if (name === 'settings.secret') return args[0] === 'key' ? state.key : null
      if (name === 'sessions.read') {
        return { total: state.turns.length, turns: state.turns, moreBefore: null }
      }
      if (name === 'network.fetch') {
        if (state.fetch) return state.fetch(args[0], args[1])
        throw new Error(`unexpected fetch ${args[0]}`)
      }
      if (name === 'status.set') {
        state.status.push(args[0])
        return null
      }
      if (name === 'views.refresh') return null
      if (name === 'random.bytes') return 'abcd1234'
      throw new Error(`unexpected call ${name}`)
    },
    on: (name, fn) => {
      (listeners[name] ??= []).push(fn)
      return () => {}
    },
  }
  delete require.cache[require.resolve('../sh.kettu/main.js')]
  const plugin = require('../sh.kettu/main.js')
  const emit = async (name, payload) => {
    for (const fn of listeners[name] ?? []) {
      const out = await fn(payload)
      if (out !== undefined) return out
    }
    return undefined
  }
  return { plugin, state, calls, emit }
}

const ok = (result) => ({ status: 200, headers: {}, body: JSON.stringify({ status: 'ok', result }) })

const blockOf = (view, type) => (view.blocks ?? []).find((b) => b.type === type)
const rowsOf = (view) => blockOf(view, 'list')?.rows ?? []
const emptyOf = (view) => blockOf(view, 'empty')
const tabsOf = (view) => (view.blocks ?? [])[0]?.actions ?? []
const RETRY_ACTION = { id: 'retry', label: '重试', icon: 'reload', primary: true }
const NO_RESULTS = {
  type: 'empty',
  title: '没找到相关记忆',
  description: '换个关键词或范围试试',
  icon: 'search',
  actions: [{ id: 'search', label: '重新搜索', icon: 'search', primary: true, open: { view: 'search' } }],
}

const FIND = {
  memories: [
    {
      context_type: 'memory',
      uri: 'viking://user/mlosun/memories/events/kettu-plugin-flow',
      level: 2,
      score: 0.81,
      abstract:
        '# Kettu 插件开发与安装流程\n从文件夹安装插件时遇到符号链接拒装，原因是 node_modules 里的链接；改用 npx 做类型检查。',
      tags: ['memory_type=events'],
    },
    {
      context_type: 'memory',
      uri: 'viking://user/mlosun/memories/entities/kettu-plugin-opencode-go-usage',
      level: 2,
      score: 0.77,
      abstract: 'kettu-plugin-opencode-go-usage\nmlosun 的 Kettu 插件项目，用 API key 查询 OpenCode Go 用量。',
      tags: ['memory_type=entities'],
    },
  ],
  resources: [
    {
      context_type: 'resource',
      uri: 'viking://resources/pi/i18n-guide',
      level: 1,
      score: 0.63,
      abstract: 'Pi 扩展中文化指南\nFork 翻译与发布流程，含术语保留与回滚方法。',
      tags: [],
    },
  ],
  skills: [
    {
      context_type: 'skill',
      uri: 'viking://user/mlosun/skills/daily-report',
      level: 0,
      score: 0.42,
      abstract: 'daily-report\n把一天的会话与消息汇总成日报。',
      tags: [],
    },
  ],
  total: 4,
}

const STATS = {
  total_memories: 7173,
  by_category: {
    profile: 0,
    preferences: 588,
    entities: 831,
    events: 4262,
    cases: 1489,
    patterns: 3,
    tools: 0,
    skills: 0,
  },
  hotness_distribution: { cold: 5869, warm: 1304, hot: 0 },
  staleness: { not_accessed_7d: 6486, not_accessed_30d: 4477, oldest_memory_age_days: 99.8 },
}

// ---------- 纯函数 ----------

test('parseFind：合并三类结果，标题取摘要首行、副标题取余下、类别来自 tags', () => {
  const { plugin } = loadPlugin()
  const entries = plugin.__internals.parseFind(FIND)
  assert.equal(entries.length, 4)
  assert.deepEqual(
    entries.map((e) => [e.type, e.title]),
    [
      ['memory', 'Kettu 插件开发与安装流程'],
      ['memory', 'kettu-plugin-opencode-go-usage'],
      ['resource', 'Pi 扩展中文化指南'],
      ['skill', 'daily-report'],
    ],
  )
  const first = entries[0]
  assert.equal(first.uri, 'viking://user/mlosun/memories/events/kettu-plugin-flow')
  assert.equal(first.score, 0.81)
  assert.equal(first.category, 'events')
  assert.deepEqual(first.tags, ['memory_type=events'])
  assert.equal(
    first.summary,
    '从文件夹安装插件时遇到符号链接拒装，原因是 node_modules 里的链接；改用 npx 做类型检查。',
  )
})

test('parseFind：容忍缺数组、缺摘要（用 uri 末段做标题）、坏条目', () => {
  const { plugin } = loadPlugin()
  const entries = plugin.__internals.parseFind({
    memories: [
      { uri: 'viking://user/mlosun/memories/entities/工具/kettu', score: 0.5 },
      { abstract: '没有 uri 的条目被跳过' },
    ],
  })
  assert.equal(entries.length, 1)
  assert.equal(entries[0].title, 'kettu')
  assert.equal(entries[0].summary, '')
  assert.equal(entries[0].category, null)
  assert.deepEqual(plugin.__internals.parseFind(null), [])
})

test('categoryLabel / scoreText / truncate：0 分是有效分数', () => {
  const { plugin } = loadPlugin()
  const { categoryLabel, scoreText, truncate, parseFind } = plugin.__internals
  assert.equal(categoryLabel('events'), '事件')
  assert.equal(categoryLabel('preferences'), '偏好')
  assert.equal(categoryLabel('weird'), null)
  assert.equal(categoryLabel(null), null)
  assert.equal(scoreText(0.7712), '0.77')
  assert.equal(scoreText(0), '0.00')
  assert.equal(scoreText(null), null)
  assert.equal(truncate('abc', 5), 'abc')
  assert.equal(truncate('abcdefgh', 5), 'abcd…')
  const zero = parseFind({ memories: [{ uri: 'viking://user/mlosun/memories/x', score: 0, abstract: 't\nb' }] })
  assert.equal(zero[0].score, 0)
  assert.equal(zero[0].category, null)
})

test('rowOf：行内容、徽标、图标、点行进详情', () => {
  const { plugin } = loadPlugin()
  const [first, , , skill] = plugin.__internals.parseFind(FIND)
  const saved = plugin.__internals.compactEntries([first, skill], 'r')
  assert.equal(saved[0].id, 'r1')
  assert.equal(saved[1].id, 'r2')
  const row = plugin.__internals.rowOf(saved[0])
  assert.equal(row.id, 'r1')
  assert.equal(row.title, 'Kettu 插件开发与安装流程')
  assert.equal(row.subtitle, first.summary)
  assert.equal(row.end, '0.81')
  assert.equal(row.icon, 'database')
  assert.deepEqual(row.badges, [
    { text: '记忆', tone: 'info' },
    { text: '事件', tone: 'neutral' },
  ])
  assert.deepEqual(row.actions, [
    { id: 'open', label: '详情', open: { view: 'memory', params: { id: 'r1' } } },
  ])
  const skillRow = plugin.__internals.rowOf(saved[1])
  assert.equal(skillRow.icon, 'sparkles')
  assert.deepEqual(skillRow.badges, [{ text: '技能', tone: 'neutral' }])
})

test('overviewBlocks：指标卡 + 分类环形图 + 冷热条形图', () => {
  const { plugin } = loadPlugin()
  const { total, blocks } = plugin.__internals.overviewBlocks(STATS)
  assert.equal(total, 7173)
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['stats', 'chart', 'chart'],
  )
  assert.deepEqual(
    blocks[0].items.map((item) => [
      item.label,
      item.value,
      item.unit ?? '',
      item.icon,
      item.note ?? '',
      item.progress ? Math.round((item.progress.done / item.progress.total) * 100) : null,
    ]),
    [
      ['记忆总数', 7173, '', 'database', '', null],
      ['最老记忆', 99.8, '天前', 'calendar', '', null],
      ['7 天未访问', 6486, '', 'clock', '占全部 90%', 90],
      ['30 天未访问', 4477, '', 'clock', '占全部 62%', 62],
    ],
  )
  assert.deepEqual(blocks[1], {
    type: 'chart',
    chart: 'donut',
    title: '分类分布',
    labels: ['事件', '案例', '实体', '偏好', '模式'],
    series: [{ name: '记忆总数', values: [4262, 1489, 831, 588, 3] }],
  })
  assert.deepEqual(blocks[2], {
    type: 'chart',
    chart: 'bar',
    size: 'small',
    title: '冷热分布',
    labels: ['冷', '温', '热'],
    series: [{ name: '条数', values: [5869, 1304, 0] }],
  })
})

test('overviewBlocks：分组为空时不塞空图，总数 0 不画进度条', () => {
  const { plugin } = loadPlugin()
  const { total, blocks } = plugin.__internals.overviewBlocks({
    total_memories: 0,
    by_category: { events: 0 },
    hotness_distribution: { cold: 0, warm: 0, hot: 0 },
    staleness: {},
  })
  assert.equal(total, 0)
  assert.deepEqual(blocks, [
    { type: 'stats', items: [{ label: '记忆总数', value: 0, icon: 'database' }] },
  ])
})

test('shareText：0、极小占比与总和为 0', () => {
  const { plugin } = loadPlugin()
  const { shareText } = plugin.__internals
  assert.equal(shareText(0, 100), '0%')
  assert.equal(shareText(1, 1000), '<1%')
  assert.equal(shareText(5, 0), '0%')
  assert.equal(shareText(100, 100), '100%')
})

test('parseFind：跳过内部 .abstract/.overview（技能除外），记忆标题用一级标题或文件名', () => {
  const { plugin } = loadPlugin()
  const entries = plugin.__internals.parseFind({
    memories: [
      {
        uri: 'viking://user/mlosun/peers/cnb.cool-mlosun-self-obsidian/memories/events/2026/12/20/Kettu 插件脑暴.md',
        score: 0.7,
        abstract: '# Summary\n2026-12-20 脑暴',
        tags: ['memory_type=events'],
      },
      {
        uri: 'viking://user/mlosun/memories/entities/工具/kettu.md',
        score: 0.8,
        abstract: '# Kettu\n说明',
        tags: ['memory_type=entities'],
      },
      { uri: 'viking://user/mlosun/memories/entities/.abstract.md', score: 0.9, abstract: '目录摘要' },
      { uri: 'viking://user/mlosun/memories/entities/.overview.md', score: 0.9, abstract: '目录概览' },
    ],
    resources: [
      { uri: 'viking://resources/openviking/docs/zh/.abstract.md', score: 0.5, abstract: '目录摘要' },
      { uri: 'viking://resources/openviking/docs/zh/about.md', score: 0.5, abstract: '这是一份介绍文档\n细节' },
    ],
    skills: [
      { uri: 'viking://user/mlosun/skills/daily-report/.abstract.md', score: 0.4, abstract: 'daily-report\n把会话汇总成日报' },
    ],
  })
  assert.deepEqual(
    entries.map((e) => [e.type, e.title]),
    [
      ['memory', 'Kettu 插件脑暴'],
      ['memory', 'Kettu'],
      ['resource', '这是一份介绍文档'],
      ['skill', 'daily-report'],
    ],
  )
})

test('displayPath：只去 viking:// 前缀，user/<id>/ 用 ~，其余用 /，解码中文', () => {
  const { plugin } = loadPlugin()
  const { displayPath } = plugin.__internals
  assert.equal(
    displayPath('viking://user/mlosun/memories/entities/%E5%B7%A5%E5%85%B7/kettu.md'),
    '~/memories/entities/工具/kettu.md',
  )
  assert.equal(
    displayPath('viking://resources/openviking/docs/zh/about.md'),
    '/resources/openviking/docs/zh/about.md',
  )
  assert.equal(displayPath('viking://agent/skills/foo/SKILL.md'), '/agent/skills/foo/SKILL.md')
  assert.equal(displayPath('viking://'), '/')
})

test('mentionItems：标题=文件名、副标题=相对目录、短 id 与分数', () => {
  const { plugin } = loadPlugin()
  const entries = [
    {
      type: 'memory',
      uri: 'viking://user/mlosun/memories/events/2026/12/20/Kettu 插件脑暴.md',
      title: 'Kettu 插件脑暴',
      summary: '',
      score: 0.81,
      category: null,
      tags: [],
    },
    {
      type: 'memory',
      uri: 'viking://user/mlosun/memories/entities/工具/kettu.md',
      title: 'kettu',
      summary: '',
      score: 0.7,
      category: null,
      tags: [],
    },
    {
      type: 'memory',
      uri: 'viking://user/mlosun/memories/profile.md',
      title: 'profile',
      summary: '',
      score: null,
      category: null,
      tags: [],
    },
  ]
  const items = plugin.__internals.mentionItems(entries)
  assert.deepEqual(items, [
    {
      id: 'ov1',
      title: 'Kettu 插件脑暴',
      icon: 'database',
      word: 'ov1',
      subtitle: '~/memories/events/2026/12/20/Kettu 插件脑暴.md',
      end: '0.81',
    },
    {
      id: 'ov2',
      title: 'kettu',
      icon: 'database',
      word: 'ov2',
      subtitle: '~/memories/entities/工具/kettu.md',
      end: '0.70',
    },
    {
      id: 'ov3',
      title: 'profile',
      icon: 'database',
      word: 'ov3',
      subtitle: '~/memories/profile.md',
    },
  ])
})

// ---------- 表单与动作 ----------

test('view.data：search 页顶部是 活动 / 搜索 / 总览 / 记忆树 切换按钮，下面是搜索表单', async () => {
  const { emit } = loadPlugin()
  const form = await emit('view.data', { view: 'search', params: {}, locale: 'zh-CN' })
  const body = blockOf(form, 'form')
  assert.deepEqual(
    body.fields.map((f) => [f.key, f.type]),
    [
      ['q', 'text'],
      ['scope', 'choice'],
    ],
  )
  assert.equal(body.fields[0].required, true)
  assert.deepEqual(
    body.fields[1].options.map((o) => o.value),
    ['all', 'memory', 'resource', 'skill'],
  )
  assert.equal(body.fields[1].value, 'all')
  assert.equal(body.submit.id, 'search')
  assert.deepEqual(
    tabsOf(form).map((a) => [a.id, a.label, a.primary === true]),
    [
      ['tab-activity', '活动', false],
      ['tab-search', '搜索', true],
      ['tab-overview', '总览', false],
      ['tab-tree', '记忆树', false],
    ],
  )
  assert.deepEqual(tabsOf(form)[0].open, { view: 'activity' })
  assert.deepEqual(tabsOf(form)[2].open, { view: 'overview' })
  assert.deepEqual(tabsOf(form)[3].open, { view: 'tree' })
  assert.equal(
    await emit('view.data', { view: 'search-page', params: {}, locale: 'zh-CN' }),
    undefined,
  )
  assert.equal(await emit('view.data', { view: 'nope', params: {}, locale: 'zh-CN' }), undefined)
})

test('view.action：search 打开结果、空关键词报错、overview / tree 打开视图、retry 刷新当前页', async () => {
  const { calls, emit } = loadPlugin()
  assert.deepEqual(
    await emit('view.action', {
      view: 'search',
      action: 'search',
      params: {},
      locale: 'zh-CN',
      values: { q: ' Kettu ', scope: 'memory' },
    }),
    { open: { view: 'results', params: { q: 'Kettu', scope: 'memory' } } },
  )
  assert.deepEqual(
    await emit('view.action', {
      view: 'search',
      action: 'search',
      params: {},
      locale: 'zh-CN',
      values: { q: '   ', scope: 'all' },
    }),
    { error: '先输入关键词' },
  )
  assert.deepEqual(
    await emit('view.action', {
      view: 'search',
      action: 'search',
      params: {},
      locale: 'zh-CN',
      values: { q: '\u00a0\u3000', scope: 'all' },
    }),
    { error: '先输入关键词' },
  )
  assert.deepEqual(
    await emit('view.action', {
      view: 'search',
      action: 'search',
      params: {},
      locale: 'zh-CN',
      values: { q: 'Kettu', scope: 'weird' },
    }),
    { open: { view: 'results', params: { q: 'Kettu', scope: 'all' } } },
  )
  assert.deepEqual(
    await emit('view.action', { view: 'search', action: 'overview', params: {}, locale: 'zh-CN' }),
    { open: { view: 'overview' } },
  )
  assert.deepEqual(
    await emit('view.action', { view: 'search', action: 'tree', params: {}, locale: 'zh-CN' }),
    { open: { view: 'tree', params: { uri: 'viking://~/memories' } } },
  )
  assert.deepEqual(
    await emit('view.action', { view: 'search', action: 'nope', params: {}, locale: 'zh-CN' }),
    { error: '没有这个动作 nope' },
  )
  assert.equal(
    await emit('view.action', {
      view: 'overview',
      action: 'retry',
      params: {},
      locale: 'zh-CN',
    }),
    undefined,
  )
  assert.deepEqual(calls.find(([n]) => n === 'views.refresh'), [
    'views.refresh',
    { view: 'overview', params: {} },
  ])
})

// ---------- 搜索结果 ----------

test('view.data results：调用 /search/find、存结果、出四行', async () => {
  const { state, calls, emit } = loadPlugin({ fetch: () => ok(FIND) })
  const out = await emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(rowsOf(out).length, 4)
  assert.deepEqual(out.scope, ['搜索「Kettu」', '全部'])
  assert.equal(rowsOf(out)[0].title, 'Kettu 插件开发与安装流程')
  assert.equal(rowsOf(out)[0].end, '0.81')
  assert.deepEqual(rowsOf(out)[0].actions[0].open, { view: 'memory', params: { id: 'r1' } })
  assert.equal(state.storage.get('results').length, 4)

  const fetchCall = calls.find(([n]) => n === 'network.fetch')
  assert.equal(fetchCall[1], 'http://127.0.0.1:1933/api/v1/search/find')
  assert.equal(fetchCall[2].method, 'POST')
  assert.equal(fetchCall[2].headers.authorization, 'Bearer ov_key_test')
  assert.equal(fetchCall[2].headers['content-type'], 'application/json')
  const body = JSON.parse(fetchCall[2].body)
  assert.equal(body.query, 'Kettu')
  assert.equal(body.limit, 20)
  assert.equal('context_type' in body, false)
})

test('view.data results：范围决定 context_type，空关键词不联网', async () => {
  const { calls, emit } = loadPlugin({ fetch: () => ok(FIND) })
  const empty = await emit('view.data', {
    view: 'results',
    params: { q: '  ', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.deepEqual(rowsOf(empty), [])
  assert.deepEqual(emptyOf(empty), {
    type: 'empty',
    title: '先输入关键词',
    description: '在搜索表单里填关键词再提交',
    icon: 'search',
    actions: [{ id: 'search', label: '去搜索', icon: 'search', primary: true, open: { view: 'search' } }],
  })
  assert.equal(calls.filter(([n]) => n === 'network.fetch').length, 0)

  const memory = await emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'memory' },
    locale: 'zh-CN',
  })
  assert.deepEqual(memory.scope, ['搜索「Kettu」', '记忆'])
  const body = JSON.parse(calls.find(([n]) => n === 'network.fetch')[2].body)
  assert.deepEqual(body.context_type, ['memory'])
})

test('view.data results：没结果给空状态；出错给错误文案', async () => {
  const none = loadPlugin({ fetch: () => ok({ memories: [], resources: [], skills: [], total: 0 }) })
  const empty = await none.emit('view.data', {
    view: 'results',
    params: { q: '不存在的东西', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.deepEqual(rowsOf(empty), [])
  assert.deepEqual(emptyOf(empty), NO_RESULTS)

  const cases = [
    [{ status: 401, headers: {}, body: '{"error":"ov_key_test"}' }, 'ov_key_test', 'OpenViking key 不对或没权限，请到插件设置里改'],
    [{ status: 403, headers: {}, body: '' }, 'ov_key_test', 'OpenViking key 不对或没权限，请到插件设置里改'],
    [{ status: 500, headers: {}, body: '' }, 'ov_key_test', 'OpenViking 返回 HTTP 500，稍后再试'],
    [{ status: 200, headers: {}, body: 'not json' }, 'ov_key_test', 'OpenViking 返回的内容看不懂'],
    [{ status: 200, headers: {}, body: '{"status":"error","result":null}' }, 'ov_key_test', 'OpenViking 返回的内容看不懂'],
    [null, null, '还没填 OpenViking API key，请到插件设置里改'],
  ]
  for (const [response, key, message] of cases) {
    const { state, emit } = loadPlugin({
      key,
      fetch:
        response === null
          ? () => ok(FIND)
          : () => response,
    })
    const out = await emit('view.data', {
      view: 'results',
      params: { q: 'Kettu', scope: 'all' },
      locale: 'zh-CN',
    })
    assert.deepEqual(rowsOf(out), [])
    assert.deepEqual(emptyOf(out), {
      type: 'empty',
      title: '查不到结果',
      description: message,
      icon: 'alert',
      actions: [RETRY_ACTION],
    })
    assert.equal(emptyOf(out).description.includes('ov_key_test'), false)
    assert.equal(JSON.stringify([...state.storage]).includes('ov_key_test'), false)
  }
})

test('view.data results：OV 报 400 当作没结果', async () => {
  const { emit } = loadPlugin({ fetch: () => ({ status: 400, headers: {}, body: '' }) })
  const out = await emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.deepEqual(rowsOf(out), [])
  assert.deepEqual(emptyOf(out), NO_RESULTS)
})

test('view.data results：断网、地址配错、自定义地址去尾斜杠', async () => {
  const offline = loadPlugin({
    fetch: () => {
      throw new Error('network down')
    },
  })
  const down = await offline.emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(emptyOf(down).description, '连不上 OpenViking，检查地址和网络后重试')

  const badUrl = loadPlugin({ url: 'ftp://example.com', fetch: () => ok(FIND) })
  const bad = await badUrl.emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(emptyOf(bad).description, 'OpenViking 地址填得不对，请到插件设置里改')

  const notSaved = loadPlugin({
    fetch: () => {
      throw new Error(
        'http://127.0.0.1:1933 is not among the domains this plugin may reach (). It needs the permission "network:..." or a configured URL setting with "network.custom".',
      )
    },
  })
  const unsaved = await notSaved.emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(
    emptyOf(unsaved).description,
    '先在插件设置里填好并保存 OpenViking 地址（如 http://127.0.0.1:1933）',
  )

  const custom = loadPlugin({ url: 'http://10.0.0.2:1933/', fetch: () => ok(FIND) })
  await custom.emit('view.data', { view: 'results', params: { q: 'Kettu', scope: 'all' }, locale: 'zh-CN' })
  assert.equal(
    custom.calls.find(([n]) => n === 'network.fetch')[1],
    'http://10.0.0.2:1933/api/v1/search/find',
  )
})

// ---------- 记忆详情 ----------

test('view.data memory：读全文、出字段与正文，超长截断', async () => {
  const body = '# Kettu 插件开发与安装流程\n正文 **加粗**'
  const longBody = '字'.repeat(25_000)
  let content = body
  const { calls, emit } = loadPlugin({
    fetch: (url) =>
      url.endsWith('/api/v1/search/find')
        ? ok(FIND)
        : content === body
          ? ok(body)
          : ok(longBody),
  })
  await emit('view.data', { view: 'results', params: { q: 'Kettu', scope: 'all' }, locale: 'zh-CN' })
  const view = await emit('view.data', { view: 'memory', params: { id: 'r1' }, locale: 'zh-CN' })
  assert.equal(view.title, 'Kettu 插件开发与安装流程')
  const fields = Object.fromEntries(view.fields.map((f) => [f.label, f.value]))
  assert.equal(fields['类型'], '记忆')
  assert.equal(fields['分类'], '事件（events）')
  assert.equal(fields['相似度'], '0.81')
  assert.equal(fields['URI'], 'viking://user/mlosun/memories/events/kettu-plugin-flow')
  assert.equal(fields['tags'], 'memory_type=events')
  assert.equal(view.fields.find((f) => f.label === 'URI').mono, true)
  assert.equal(view.body, body)
  const read = calls.filter(([n]) => n === 'network.fetch').at(-1)
  assert.equal(
    read[1],
    `http://127.0.0.1:1933/api/v1/content/read?uri=${encodeURIComponent('viking://user/mlosun/memories/events/kettu-plugin-flow')}`,
  )
  assert.equal(read[2].method, 'GET')

  content = longBody
  const long = await emit('view.data', { view: 'memory', params: { id: 'r1' }, locale: 'zh-CN' })
  assert.equal(long.body.length, 20_000)
  assert.equal(long.body.endsWith('…（内容较长，已截断）'), true)

  await assert.rejects(
    () => emit('view.data', { view: 'memory', params: { id: 'r99' }, locale: 'zh-CN' }),
    /这条结果已过期，请重新搜索/,
  )
  const noResults = loadPlugin({ fetch: () => ok(FIND) })
  await assert.rejects(
    () => noResults.emit('view.data', { view: 'memory', params: { id: 'r1' }, locale: 'zh-CN' }),
    /这条结果已过期，请重新搜索/,
  )
})

// ---------- 总览 ----------

test('splitFrontmatter：拆出元数据、嵌套点号、列表并入、无闭合不吞正文', () => {
  const { plugin } = loadPlugin()
  const { splitFrontmatter, normalizeQuery, formatBytes } = plugin.__internals
  const split = splitFrontmatter(
    '---\ndirectory: viking://x/\ngenerated_by:\n  component: SemanticProcessor\n  trigger: resource_ingest\ntags:\n  - a\n  - b\n---\n\n# 标题\n正文',
  )
  assert.deepEqual(split.meta, [
    { key: 'directory', value: 'viking://x/' },
    { key: 'generated_by.component', value: 'SemanticProcessor' },
    { key: 'generated_by.trigger', value: 'resource_ingest' },
    { key: 'tags', value: 'a b' },
  ])
  assert.equal(split.body, '# 标题\n正文')
  assert.deepEqual(splitFrontmatter('---\nnot closed\n正文'), {
    meta: [],
    body: '---\nnot closed\n正文',
  })
  assert.deepEqual(splitFrontmatter('# 普通正文\n---\nx: 1\n---'), {
    meta: [],
    body: '# 普通正文\n---\nx: 1\n---',
  })
  assert.equal(normalizeQuery('  Kettu\u00a0插件\u3000 '), 'Kettu 插件')
  assert.equal(normalizeQuery('\u0085'), '')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2848), '2.8 KB')
  assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB')
})

test('view.data tree：从 viking:// 根列目录、目录再进、文件进详情、scope 是路径', async () => {
  const LS = [
    { uri: 'viking://user/mlosun/memories/cases', isDir: true, size: 0, abstract: '本目录为案例库\n第二行', modTime: 0 },
    { uri: 'viking://user/mlosun/memories/events', isDir: true, size: 0, abstract: 'Remembered events', modTime: 0 },
    {
      uri: 'viking://user/mlosun/memories/profile.md',
      isDir: false,
      size: 5621,
      abstract: '# mlosun\n- 已婚，有一子',
      modTime: 0,
    },
  ]
  const { calls, emit } = loadPlugin({
    treeRoot: 'viking://',
    fetch: (url) => ok(url.includes('2026') ? [] : LS),
  })
  const root = await emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(root.scope, ['viking://', '根目录'])
  assert.equal(rowsOf(root).length, 3)
  const [dir, , file] = rowsOf(root)
  assert.equal(dir.title, 'cases')
  assert.equal(dir.icon, 'folder')
  assert.equal(dir.subtitle, '本目录为案例库 第二行')
  assert.deepEqual(dir.badges, [{ text: '内置', tone: 'neutral' }])
  assert.deepEqual(dir.actions, [
    {
      id: 'open',
      label: '打开目录',
      open: { view: 'tree', params: { uri: 'viking://user/mlosun/memories/cases' } },
    },
  ])
  assert.equal(file.title, 'profile.md')
  assert.equal(file.icon, 'file')
  assert.equal(file.subtitle, '# mlosun - 已婚，有一子')
  assert.deepEqual(file.badges, [{ text: '内置', tone: 'neutral' }])
  assert.equal(file.end, '5.5 KB')
  assert.deepEqual(file.actions, [
    {
      id: 'open',
      label: '查看',
      open: { view: 'memory', params: { uri: 'viking://user/mlosun/memories/profile.md' } },
    },
  ])
  assert.equal(
    calls.find(([n]) => n === 'network.fetch')[1],
    `http://127.0.0.1:1933/api/v1/fs/ls?uri=${encodeURIComponent('viking://')}&limit=200`,
  )

  const sub = await emit('view.data', {
    view: 'tree',
    params: { uri: 'viking://user/mlosun/memories/events/2026' },
    locale: 'zh-CN',
  })
  assert.deepEqual(sub.scope, ['viking://', 'memories', 'events', '2026'])
  assert.deepEqual(rowsOf(sub), [])
  assert.equal(emptyOf(sub).title, '这个目录里没有内容')

  const failed = loadPlugin({ fetch: () => ({ status: 401, headers: {}, body: '' }) })
  const denied = await failed.emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(rowsOf(denied), [])
  assert.deepEqual(emptyOf(denied), {
    type: 'empty',
    title: '查不到目录',
    description: 'OpenViking key 不对或没权限，请到插件设置里改',
    icon: 'alert',
    actions: [
      RETRY_ACTION,
      { id: 'tree-root', label: '回到记忆树根目录', icon: 'folder', open: { view: 'tree' } },
    ],
  })
})

test('builtinVikingOf：标记 OpenViking 规范目录骨架与内置记忆，用户自定义和深层内容不标', () => {
  const { plugin } = loadPlugin()
  const { builtinVikingOf } = plugin.__internals
  for (const name of ['resources', 'system', 'user', 'agent']) {
    assert.equal(builtinVikingOf(`viking://${name}`, true), true, name)
  }
  for (const name of ['memories', 'peers', 'privacy', 'resources', 'sessions', 'skills', 'temp', 'tools']) {
    assert.equal(builtinVikingOf(`viking://user/mlosun/${name}`, true), true, name)
    assert.equal(builtinVikingOf(`viking://~/${name}`, true), true, `~/${name}`)
  }
  for (const name of ['preferences', 'entities', 'events', 'cases', 'trajectories', 'experiences']) {
    assert.equal(builtinVikingOf(`viking://user/mlosun/memories/${name}`, true), true, name)
  }
  assert.equal(builtinVikingOf('viking://~/memories/entities', true), true)
  assert.equal(
    builtinVikingOf('viking://user/mlosun/peers/cnb.cool-mlosun-self-obsidian/memories/events', true),
    true,
  )
  assert.equal(
    builtinVikingOf('viking://user/mlosun/peers/cnb.cool-mlosun-self-obsidian/resources', true),
    true,
  )
  for (const name of ['profile.md', 'identity.md', 'soul.md']) {
    assert.equal(builtinVikingOf(`viking://user/mlosun/memories/${name}`, false), true, name)
  }
  for (const name of ['skills', 'tools']) {
    assert.equal(builtinVikingOf(`viking://agent/${name}`, true), true, `agent/${name}`)
  }
  assert.equal(builtinVikingOf('viking://user/mlosun', true), false)
  assert.equal(builtinVikingOf('viking://resources/openviking', true), false)
  assert.equal(builtinVikingOf('viking://user/mlosun/memories/custom', true), false)
  assert.equal(builtinVikingOf('viking://user/mlosun/memories/cases/2026', true), false)
  assert.equal(builtinVikingOf('viking://user/mlosun/memories/soul.md', true), false)
  assert.equal(builtinVikingOf('viking://user/mlosun/memories/cases', false), false)
  assert.equal(builtinVikingOf('viking://user/mlosun/memories/cases/2026/a.md', false), false)
  assert.equal(builtinVikingOf('viking://resources/openviking/memories/events', true), false)
})

test('view.data tree：超长 uri（>200 字）改存短 id，memory 视图也能按 node 打开', async () => {
  const longUri = `viking://resources/${'长'.repeat(200)}/doc.md`
  const { state, emit } = loadPlugin({
    fetch: (url) => (url.includes('/content/read') ? ok('# 长文\n正文') : ok([{ uri: longUri, isDir: false, size: 10, abstract: '' }])),
  })
  const tree = await emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(rowsOf(tree)[0].actions[0].open, { view: 'memory', params: { node: 'abcd1234' } })
  assert.equal(rowsOf(tree)[0].badges, undefined)
  assert.equal(state.storage.get('tree:abcd1234'), longUri)

  const view = await emit('view.data', {
    view: 'memory',
    params: { node: 'abcd1234' },
    locale: 'zh-CN',
  })
  assert.equal(view.title, '长文')
  assert.equal(view.body, '# 长文\n正文')
})

test('view.data memory（uri 参数）：frontmatter 拆成字段，正文只留 Markdown', async () => {
  const fm =
    '---\ndirectory: viking://resources/openviking/skills/daily-report/\ngenerated_by:\n  component: SemanticProcessor\n---\n\n# 日报技能\n\n正文 **说明**'
  const { emit } = loadPlugin({ fetch: () => ok(fm) })
  const view = await emit('view.data', {
    view: 'memory',
    params: { uri: 'viking://user/mlosun/skills/daily-report/.abstract.md' },
    locale: 'zh-CN',
  })
  assert.equal(view.title, '日报技能')
  const fields = Object.fromEntries(view.fields.map((f) => [f.label, f.value]))
  assert.equal(fields['类型'], '技能')
  assert.equal(fields['directory'], 'viking://resources/openviking/skills/daily-report/')
  assert.equal(fields['generated_by.component'], 'SemanticProcessor')
  assert.equal(fields['分类'], undefined)
  assert.equal(view.body, '# 日报技能\n\n正文 **说明**')
  assert.equal(view.body.includes('---'), false)

  const tree = loadPlugin({ fetch: () => ok('## 内容\n正文') })
  const events = await tree.emit('view.data', {
    view: 'memory',
    params: { uri: 'viking://user/mlosun/memories/events/2026/kettu-plugin-flow.md' },
    locale: 'zh-CN',
  })
  assert.equal(events.title, 'kettu-plugin-flow')
  const eventFields = Object.fromEntries(events.fields.map((f) => [f.label, f.value]))
  assert.equal(eventFields['类型'], '记忆')
  assert.equal(eventFields['分类'], '事件（events）')

  const withH1 = loadPlugin({ fetch: () => ok('# 一级标题\n正文') })
  const h1 = await withH1.emit('view.data', {
    view: 'memory',
    params: { uri: 'viking://user/mlosun/memories/entities/x.md' },
    locale: 'zh-CN',
  })
  assert.equal(h1.title, '一级标题')
})

test('headingTitle：只认第一个非空行的一级标题', () => {
  const { plugin } = loadPlugin()
  const { headingTitle } = plugin.__internals
  assert.equal(headingTitle('# 标题\n正文'), '标题')
  assert.equal(headingTitle('\n# 标题 #\n正文'), '标题')
  assert.equal(headingTitle('## 二级\n正文'), '')
  assert.equal(headingTitle('正文\n# 标题'), '')
  assert.equal(headingTitle(''), '')
})

test('view.data memory：整篇超过 256 KB 时退回只读前 400 行并注明', async () => {
  const calls = []
  const { emit } = loadPlugin({
    fetch: (url) => {
      calls.push(url)
      if (!url.includes('limit=')) throw new Error('The response is larger than 256 KB')
      return ok('前半段内容')
    },
  })
  const view = await emit('view.data', {
    view: 'memory',
    params: { uri: 'viking://user/mlosun/memories/entities/kettu.md' },
    locale: 'zh-CN',
  })
  assert.equal(view.body, '前半段内容\n\n…（内容较长，只读了前 400 行）')
  const reads = calls.filter((u) => u.includes('/api/v1/content/read'))
  assert.equal(reads.length, 2)
  assert.equal(reads[1].includes('&limit=400'), true)
  assert.equal(view.title, 'kettu')
})

test('view.data overview：指标卡 + 图表，60 秒内复用缓存，设 status 行（同文案不重复）', async () => {
  const { state, calls, emit } = loadPlugin({ fetch: () => ok(STATS) })
  const view = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(view.scope, ['记忆总览'])
  assert.deepEqual(
    view.blocks.map((b) => b.type),
    ['buttons', 'stats', 'chart', 'chart'],
  )
  const metrics = (view.blocks ?? []).find((b) => b.type === 'stats')
  assert.equal(metrics.items.length, 4)
  assert.equal(metrics.items[0].label, '记忆总数')
  assert.equal(metrics.items[0].value, 7173)
  const charts = (view.blocks ?? []).filter((b) => b.type === 'chart')
  assert.equal(charts[0].chart, 'donut')
  assert.equal(charts[1].chart, 'bar')
  assert.equal(view.body, undefined)
  assert.equal(view.fields, undefined)
  assert.deepEqual(state.status, ['记忆 7173 条'])
  const again = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(again.blocks, view.blocks)
  assert.deepEqual(state.status, ['记忆 7173 条'])
  assert.equal(calls.filter(([n]) => n === 'network.fetch').length, 1)
})

test('view.data overview：先用旧缓存秒开，后台刷新到新值后 views.refresh', async () => {
  let fetchCount = 0
  const { state, calls, emit } = loadPlugin({
    fetch: () => {
      fetchCount += 1
      return ok({ ...STATS, total_memories: 7200 })
    },
  })
  state.storage.set('stats:cache', {
    at: Date.now() - 120_000,
    result: { ...STATS, total_memories: 7173 },
  })
  const stale = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.equal(blockOf(stale, 'stats').items[0].value, 7173)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(fetchCount, 1)
  assert.deepEqual(calls.find(([n]) => n === 'views.refresh'), [
    'views.refresh',
    { view: 'overview', params: {} },
  ])
  const fresh = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.equal(blockOf(fresh, 'stats').items[0].value, 7200)
  assert.equal(fetchCount, 1)
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(calls.filter(([n]) => n === 'views.refresh').length, 1)
})

test('view.data overview：接口出错给空状态和文案', async () => {
  const { emit } = loadPlugin({ fetch: () => ({ status: 401, headers: {}, body: '' }) })
  const view = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(rowsOf(view), [])
  assert.deepEqual(emptyOf(view), {
    type: 'empty',
    title: '查不到总览',
    description: 'OpenViking key 不对或没权限，请到插件设置里改',
    icon: 'alert',
    actions: [RETRY_ACTION],
  })
})

// ---------- @ 提及 ----------

test('treeRoot 设置：view.action tree 与无参数的 tree 视图都从设置里的根开始', async () => {
  const { calls, emit } = loadPlugin({
    treeRoot: 'viking://~/memories',
    fetch: () => ok([]),
  })
  assert.deepEqual(
    await emit('view.action', { view: 'search', action: 'tree', params: {}, locale: 'zh-CN' }),
    { open: { view: 'tree', params: { uri: 'viking://~/memories' } } },
  )
  const view = await emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(view.scope, ['viking://', '~', 'memories'])
  assert.equal(
    calls.find(([n]) => n === 'network.fetch')[1],
    `http://127.0.0.1:1933/api/v1/fs/ls?uri=${encodeURIComponent('viking://~/memories')}&limit=200`,
  )
})

test('mentionScope 设置：与记忆树同一套三档 —— 个人区带 target_uri，整个 OpenViking 不带', async () => {
  const personal = loadPlugin({
    mentionScope: 'viking://~/',
    fetch: () =>
      ok({
        memories: [
          {
            uri: 'viking://user/mlosun/peers/cnb.cool-mlosun-self-obsidian/memories/entities/工具/kettu.md',
            score: 0.8,
          },
          { uri: 'viking://user/mlosun/memories/entities/.abstract.md', score: 0.9 },
        ],
        resources: [{ uri: 'viking://user/mlosun/resources/x/y.md', score: 0.5 }],
        skills: [{ uri: 'viking://user/mlosun/skills/daily-report/.abstract.md', score: 0.4 }],
      }),
  })
  const out = await personal.emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' })
  assert.deepEqual(out.items, [
    {
      id: 'ov1',
      title: 'kettu',
      icon: 'database',
      word: 'ov1',
      subtitle: '~/peers/cnb.cool-mlosun-self-obsidian/memories/entities/工具/kettu.md',
      end: '0.80',
    },
    {
      id: 'ov2',
      title: 'y',
      icon: 'file',
      word: 'ov2',
      subtitle: '~/resources/x/y.md',
      end: '0.50',
    },
    {
      id: 'ov3',
      title: 'daily-report',
      icon: 'sparkles',
      word: 'ov3',
      subtitle: '~/skills/daily-report/',
      end: '0.40',
    },
  ])
  const bodyPersonal = JSON.parse(personal.calls.find(([n]) => n === 'network.fetch')[2].body)
  assert.equal(bodyPersonal.target_uri, 'viking://~/')

  const global = loadPlugin({
    mentionScope: 'viking://',
    fetch: () =>
      ok({
        memories: [
          { uri: 'viking://user/mlosun/memories/events/2026/12/20/x.md', score: 0.8 },
        ],
        resources: [
          { uri: 'viking://resources/openviking/docs/zh/about.md', score: 0.7 },
          { uri: 'viking://resources/openviking/docs/zh/.abstract.md', score: 0.99 },
        ],
        skills: [
          { uri: 'viking://user/mlosun/skills/daily-report/.abstract.md', score: 0.6 },
        ],
      }),
  })
  const allOut = await global.emit('mention.search', { source: 'memories', query: 'x', locale: 'zh-CN' })
  assert.deepEqual(allOut.items, [
    {
      id: 'ov1',
      title: 'x',
      icon: 'database',
      word: 'ov1',
      subtitle: '~/memories/events/2026/12/20/x.md',
      end: '0.80',
    },
    {
      id: 'ov2',
      title: 'about',
      icon: 'file',
      word: 'ov2',
      subtitle: '/resources/openviking/docs/zh/about.md',
      end: '0.70',
    },
    {
      id: 'ov3',
      title: 'daily-report',
      icon: 'sparkles',
      word: 'ov3',
      subtitle: '~/skills/daily-report/',
      end: '0.60',
    },
  ])
  const bodyAll = JSON.parse(global.calls.find(([n]) => n === 'network.fetch')[2].body)
  assert.equal('target_uri' in bodyAll, false)
  assert.equal('context_type' in bodyAll, false)
})

test('mention.search：只查我的记忆（target_uri），标题=文件名、副标题=目录，存短 id 映射', async () => {
  const { state, calls, emit } = loadPlugin({ fetch: () => ok(FIND) })
  assert.deepEqual(
    await emit('mention.search', { source: 'memories', query: '', locale: 'zh-CN' }),
    { items: [] },
  )
  assert.equal(calls.filter(([n]) => n === 'network.fetch').length, 0)

  const out = await emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' })
  assert.deepEqual(out.items, [
    {
      id: 'ov1',
      title: 'kettu-plugin-flow',
      icon: 'database',
      word: 'ov1',
      subtitle: '~/memories/events/kettu-plugin-flow',
      end: '0.81',
    },
    {
      id: 'ov2',
      title: 'kettu-plugin-opencode-go-usage',
      icon: 'database',
      word: 'ov2',
      subtitle: '~/memories/entities/kettu-plugin-opencode-go-usage',
      end: '0.77',
    },
  ])
  const body = JSON.parse(calls.find(([n]) => n === 'network.fetch')[2].body)
  assert.equal(body.query, 'Kettu')
  assert.equal(body.limit, 8)
  assert.equal(body.target_uri, 'viking://~/memories')
  assert.equal(
    JSON.parse(JSON.stringify(state.storage.get('mention:ov1'))).uri,
    'viking://user/mlosun/memories/events/kettu-plugin-flow',
  )

  // 每次 @ 搜索清掉旧的 mention:* 键，只留新一批
  const one = loadPlugin({ fetch: () => ok({ memories: [FIND.memories[0]], resources: [], skills: [] }) })
  await one.emit('mention.search', { source: 'memories', query: 'a', locale: 'zh-CN' })
  assert.deepEqual([...one.state.storage.keys()].filter((k) => k.startsWith('mention:')), ['mention:ov1'])
  await one.emit('mention.search', { source: 'memories', query: 'b', locale: 'zh-CN' })
  assert.deepEqual([...one.state.storage.keys()].filter((k) => k.startsWith('mention:')), ['mention:ov1'])
})

test('mention.search：跳过目录摘要文件（.abstract.md / .overview.md）', async () => {
  const { emit } = loadPlugin({
    fetch: () =>
      ok({
        memories: [
          { uri: 'viking://user/mlosun/memories/events/.abstract.md', score: 0.9, abstract: '目录摘要' },
          { uri: 'viking://user/mlosun/memories/entities/.overview.md', score: 0.8, abstract: '概览' },
          { uri: 'viking://user/mlosun/memories/entities/工具/kettu.md', score: 0.7, abstract: '# Kettu' },
        ],
        resources: [],
        skills: [],
      }),
  })
  const out = await emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' })
  assert.deepEqual(out.items.map((i) => [i.title, i.subtitle, i.end]), [
    ['kettu', '~/memories/entities/工具/kettu.md', '0.70'],
  ])
})

test('mention.search：空白词不联网；OV 报 400 当作没搜到', async () => {
  const spaces = loadPlugin({ fetch: () => ok(FIND) })
  assert.deepEqual(
    await spaces.emit('mention.search', { source: 'memories', query: '\u00a0\u3000', locale: 'zh-CN' }),
    { items: [] },
  )
  assert.equal(spaces.calls.filter(([n]) => n === 'network.fetch').length, 0)

  const bad = loadPlugin({ fetch: () => ({ status: 400, headers: {}, body: '' }) })
  assert.deepEqual(
    await bad.emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' }),
    { items: [] },
  )
})

test('mention.search：来源不对回空；接口出错抛出文案', async () => {
  const { emit } = loadPlugin({ fetch: () => ({ status: 401, headers: {}, body: '' }) })
  assert.deepEqual(
    await emit('mention.search', { source: 'other', query: 'Kettu', locale: 'zh-CN' }),
    { items: [] },
  )
  await assert.rejects(
    () => emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' }),
    /OpenViking key 不对或没权限，请到插件设置里改/,
  )
})

test('mention.content：按短 id 取全文，超长截到 16,000 字；过期报错', async () => {
  const longBody = 'x'.repeat(20_000)
  const { state, emit } = loadPlugin({
    fetch: (url) =>
      url.endsWith('/api/v1/search/find') ? ok(FIND) : ok(longBody),
  })
  await emit('mention.search', { source: 'memories', query: 'Kettu', locale: 'zh-CN' })
  const out = await emit('mention.content', { source: 'memories', item: 'ov1', locale: 'zh-CN' })
  assert.equal(out.title, 'kettu-plugin-flow')
  assert.equal(out.text.length, 16_000)
  assert.equal(out.text.endsWith('…（已截断）'), true)
  assert.equal(JSON.stringify([...state.storage]).includes('ov_key_test'), false)

  await assert.rejects(
    () => emit('mention.content', { source: 'memories', item: 'ov99', locale: 'zh-CN' }),
    /这条记忆已过期，请重新 @ 搜索/,
  )
})

// ---------- 清单 ----------

test('mention.search：迟到的旧回答不覆盖 storage 里的 mention 映射', async () => {
  let resolveFirst = () => {}
  let calls = 0
  const { state, emit } = loadPlugin({
    fetch: () => {
      calls += 1
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = () =>
            resolve(
              ok({
                memories: [
                  { uri: 'viking://user/mlosun/memories/events/old.md', score: 0.5 },
                ],
              }),
            )
        })
      }
      return ok({
        memories: [{ uri: 'viking://user/mlosun/memories/events/new.md', score: 0.6 }],
      })
    },
  })
  const first = emit('mention.search', { source: 'memories', query: 'o', locale: 'zh-CN' })
  const second = await emit('mention.search', { source: 'memories', query: 'on', locale: 'zh-CN' })
  assert.equal(second.items[0].title, 'new')
  assert.equal(
    JSON.parse(JSON.stringify(state.storage.get('mention:ov1'))).uri.endsWith('/new.md'),
    true,
  )
  resolveFirst()
  const stale = await first
  assert.equal(stale.items[0].title, 'old')
  assert.equal(
    JSON.parse(JSON.stringify(state.storage.get('mention:ov1'))).uri.endsWith('/new.md'),
    true,
  )
})

test('view.data memory：二进制文件不给当文本展示', async () => {
  const { emit } = loadPlugin({ fetch: () => ok('PNG\u0000\u0000binary') })
  await assert.rejects(
    () =>
      emit('view.data', {
        view: 'memory',
        params: { uri: 'viking://resources/x/a.png' },
        locale: 'zh-CN',
      }),
    /这个文件不是文本，读不了/,
  )
})

test('view.data：失效的 node 短 id 给明确提示（树 / 详情）', async () => {
  const { calls, emit } = loadPlugin({ fetch: () => ok([]) })
  const tree = await emit('view.data', {
    view: 'tree',
    params: { node: 'deadbeef' },
    locale: 'zh-CN',
  })
  assert.deepEqual(rowsOf(tree), [])
  assert.deepEqual(emptyOf(tree), {
    type: 'empty',
    title: '这个目录记录已过期',
    description: '短 id 已清理，请重新打开记忆树根目录',
    icon: 'folder',
    actions: [
      { id: 'tree-root', label: '回到记忆树根目录', icon: 'folder', primary: true, open: { view: 'tree' } },
    ],
  })
  assert.equal(calls.filter(([n]) => n === 'network.fetch').length, 0)
  await assert.rejects(
    () => emit('view.data', { view: 'memory', params: { node: 'deadbeef' }, locale: 'zh-CN' }),
    /这个文件的记录已过期，请重新打开记忆树/,
  )
})

test('assets/icon.png：正方形 PNG 512×512，符合 Kettu 图标要求', async () => {
  const { readFile } = await import('node:fs/promises')
  const icon = await readFile(new URL('../assets/icon.png', import.meta.url))
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(icon.subarray(12, 16).toString('latin1'), 'IHDR')
  assert.equal(icon.readUInt32BE(16), 512)
  assert.equal(icon.readUInt32BE(20), 512)
  assert.ok(icon.length <= 512 * 1024)
})

test('plugin.json 与脚本对得上', async () => {
  const { readFile } = await import('node:fs/promises')
  const raw = await readFile(new URL('../plugin.json', import.meta.url), 'utf8')
  const manifest = JSON.parse(raw)
  const ext = manifest.extensions['sh.kettu']
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json')
  assert.equal(manifest.displayName, 'OpenViking 记忆')
  assert.equal(ext.api, 1)
  assert.equal(ext.kettu, '>=0.1.98')
  assert.equal(ext.script, './sh.kettu/main.js')
  assert.deepEqual(ext.permissions, ['network.custom', 'prompt.attach', 'sessions.summary', 'sessions.content'])
  const settings = Object.fromEntries(ext.settings.map((s) => [s.key, s]))
  assert.equal(settings.url.type, 'url')
  assert.equal(settings.url.required, true)
  assert.equal('default' in settings.url, false)
  assert.equal(settings.key.type, 'secret')
  assert.equal(settings.key.required, true)
  assert.equal('default' in settings.key, false)
  assert.equal(settings.treeRoot.type, 'select')
  assert.equal(settings.treeRoot.default, 'viking://~/memories')
  assert.deepEqual(
    settings.treeRoot.options.map((o) => o.value),
    ['viking://', 'viking://~/', 'viking://~/memories'],
  )
  assert.equal(settings.mentionScope.type, 'select')
  assert.equal(settings.mentionScope.default, 'viking://~/memories')
  assert.deepEqual(
    settings.mentionScope.options.map((o) => o.value),
    ['viking://', 'viking://~/', 'viking://~/memories'],
  )
  assert.deepEqual(
    ext.views.map((v) => [v.id, v.kind, v.pane === true, v.page === true]),
    [
      ['search', 'page', false, false],
      ['results', 'page', false, false],
      ['tree', 'page', false, false],
      ['memory', 'detail', false, false],
      ['overview', 'page', false, false],
      ['activity', 'page', true, false],
      ['activity-detail', 'detail', false, false],
    ],
  )
  assert.equal(ext.views.filter((v) => v.pane === true).length, 1)
  assert.equal(ext.views.find((v) => v.id === 'activity').title['zh-CN'], 'OpenViking 记忆')
  assert.equal(ext.views.find((v) => v.id === 'search').title['zh-CN'], '搜索')
  assert.equal(ext.views.find((v) => v.id === 'overview').title['zh-CN'], '总览')
  assert.equal(ext.views.filter((v) => v.page === true).length, 0)
  assert.deepEqual(ext.mentions.map((m) => [m.id, m.icon]), [['memories', 'database']])
  assert.equal(ext.tools, undefined)
  assert.equal(ext.actions, undefined)
})

// ---------- 本会话活动 ----------

const OV_ACTIVITY_SESSION = 'pi-test-0001'
const ACTIVITY_SESSION = {
  id: '11111111-2222-4333-8444-555555555555',
  title: '测试会话',
  project: '/tmp',
  agent: 'pi',
  state: 'ready',
  doing: null,
  parentId: null,
  createdAt: Date.parse('2026-12-23T06:00:00Z'),
  updatedAt: Date.parse('2026-12-23T06:50:00Z'),
  archived: false,
}
const toolCall = (id, title, input, output = '') => ({
  id,
  title,
  kind: 'other',
  status: 'completed',
  input: JSON.stringify(input),
  inputChars: 0,
  output,
  outputChars: 0,
})
const ACTIVITY_TURNS = [
  {
    number: 1,
    agent: 'pi',
    user: '查一下记忆',
    assistant: '好',
    tools: [
      toolCall('t:call_ov1', 'openviking_search', { query: 'Kettu 插件' }, 'Found 2 item(s):\n- [memory 87%] viking://user/mlosun/memories/entities/kettu.md'),
      toolCall('t:call_ov2', 'openviking_read', { uri: 'viking://user/mlosun/memories/entities/kettu.md' }, '# Kettu'),
    ],
  },
  {
    number: 2,
    agent: 'pi',
    user: '记一下',
    assistant: '好',
    tools: [
      toolCall('t:call_ov3', 'openviking_edit', {
        uri: 'viking://user/mlosun/memories/entities/kettu.md',
        old_string: '旧内容',
        new_string: '新内容',
      }, 'Edited'),
    ],
  },
]
const ACTIVITY_DIFF = '--- a\n+++ b\n@@ -0,0 +1,1 @@\n+新内容'

function activityFetch({ content = '# 读到的记忆\n\n正文' } = {}) {
  return (url, init) => {
    const path = url.replace('http://127.0.0.1:1933', '')
    if (path === '/api/v1/sessions') {
      return ok([
        {
          session_id: OV_ACTIVITY_SESSION,
          uri: `viking://user/mlosun/sessions/${OV_ACTIVITY_SESSION}`,
          mod_time: '2026-12-23T08:00:00Z',
        },
      ])
    }
    if (path === '/api/v1/sessions/history') {
      const body = JSON.parse(init.body)
      const found = body.query === '查一下记忆'
      return ok({ text: found ? 'Search "查一下记忆": 1 matching line in 1 item' : `Search "${body.query}": No match` })
    }
    if (path.startsWith('/api/v1/snapshot/log?')) {
      return ok([
        {
          oid: 'c0ffee0000000000000000000000000000000001',
          parents: ['c0ffee0000000000000000000000000000000000'],
          committer: { time_seconds: 1798008588 },
          message: `Update experience memories from session commit viking://user/mlosun/sessions/${OV_ACTIVITY_SESSION}/history/archive_001`,
        },
      ])
    }
    if (path.startsWith('/api/v1/snapshot/diff-paths?')) {
      return ok({
        changes: [
          { uri: 'viking://user/mlosun/memories/experiences/新经验.md', change_type: 'added' },
          { uri: 'viking://user/mlosun/memories/experiences/改旧.md', change_type: 'modified' },
          { uri: 'viking://user/mlosun/memories/experiences/删掉.md', change_type: 'deleted' },
        ],
      })
    }
    if (path.startsWith('/api/v1/snapshot/diff?')) return ok({ diff_text: ACTIVITY_DIFF })
    if (path.startsWith('/api/v1/content/read?')) return ok(content)
    throw new Error(`unexpected fetch ${path}`)
  }
}

test('ovToolAction：只认 OpenViking 工具名（含 mcp__ 前缀）', () => {
  const { plugin } = loadPlugin()
  const { ovToolAction } = plugin.__internals
  assert.equal(ovToolAction('openviking_read'), 'read')
  assert.equal(ovToolAction('mcp__openviking__search'), 'search')
  assert.equal(ovToolAction('bash'), null)
  assert.equal(ovToolAction('openviking_read() { :; }; echo skip'), null)
})

test('toolActivityItems：读 / 查 / 改 / 写 / 记 / 删 各自的条目与字段', () => {
  const { plugin } = loadPlugin()
  const { toolActivityItems } = plugin.__internals
  const items = (call) => toolActivityItems(call, 3)
  const uris = toolActivityItems(
    toolCall('t:1', 'openviking_read', { uris: ['viking://user/mlosun/memories/entities/a.md', 'viking://user/mlosun/memories/events/b.md'] }),
    3,
  )
  assert.deepEqual(uris.map((i) => [i.kind, i.title, i.turn]), [
    ['read', 'a', 3],
    ['read', 'b', 3],
  ])
  const search = items(toolCall('t:2', 'openviking_search', { query: 'Kettu 插件' }, '- [memory 87%] viking://user/mlosun/memories/entities/kettu.md'))[0]
  assert.equal(search.kind, 'query')
  assert.equal(search.label, '搜索「Kettu 插件」')
  assert.deepEqual(search.hits, ['viking://user/mlosun/memories/entities/kettu.md'])
  const list = items(toolCall('t:3', 'openviking_list', { uri: 'viking://user/mlosun/memories/entities' }))[0]
  assert.equal(list.kind, 'query')
  assert.equal(list.label, '列目录 ~/memories/entities')
  const edit = items(toolCall('t:4', 'openviking_edit', { uri: 'viking://user/mlosun/memories/cases/x.md', old_string: '旧', new_string: '新' }))[0]
  assert.deepEqual([edit.kind, edit.oldText, edit.newText, edit.tool], ['edit', '旧', '新', 'openviking_edit'])
  assert.equal(items(toolCall('t:5', 'openviking_write', { uri: 'viking://user/mlosun/memories/cases/y.md', mode: 'create', content: 'c' }))[0].kind, 'add')
  assert.equal(items(toolCall('t:6', 'openviking_write', { uri: 'viking://user/mlosun/memories/cases/y.md', mode: 'append', content: 'c' }))[0].kind, 'edit')
  const remember = items(toolCall('t:7', 'openviking_remember', { messages: [{ role: 'user', content: '第一行结论\n细节' }] }))[0]
  assert.deepEqual([remember.kind, remember.label], ['add', '第一行结论'])
  const forget = items(toolCall('t:8', 'openviking_forget', { uri: 'viking://user/mlosun/memories/cases/z.md' }))[0]
  assert.deepEqual([forget.kind, forget.title], ['del', 'z'])
  assert.deepEqual(items({ ...toolCall('t:9', 'openviking_read', { uri: 'viking://x/a.md' }), status: 'failed' }), [])
  assert.deepEqual(items(toolCall('t:10', 'openviking_health', {})), [])
  assert.deepEqual(items(toolCall('t:11', 'bash', { command: 'ls' })), [])
})

test('activityRowOf：徽标在最前（唯一徽标）、无图标；自动抽取给时间，工具调用给轮次', () => {
  const { plugin } = loadPlugin()
  const { activityRowOf, formatClock } = plugin.__internals
  const readRow = activityRowOf(
    { id: 'a1', kind: 'read', source: 'tool', tool: 'openviking_read', turn: 2, uri: 'viking://user/mlosun/memories/entities/kettu.md', title: 'kettu' },
    'sess-1',
  )
  assert.deepEqual(readRow.badges, [{ text: '读取', tone: 'info' }])
  assert.equal(readRow.icon, undefined)
  assert.equal(readRow.title, 'kettu')
  assert.equal(readRow.subtitle, 'openviking_read · 实体')
  assert.equal(readRow.end, '第 2 轮')
  assert.deepEqual(readRow.actions[0].open, { view: 'activity-detail', params: { s: 'sess-1', id: 'a1' } })
  const queryRow = activityRowOf(
    { id: 'a2', kind: 'query', source: 'tool', tool: 'openviking_search', turn: 1, label: '搜索「Kettu」', hits: ['viking://x'] },
    'sess-1',
  )
  assert.equal(queryRow.subtitle, 'openviking_search · 命中 1 条')
  const timeMs = new Date(2026, 11, 23, 14, 12).getTime()
  const autoRow = activityRowOf(
    { id: 'a3', kind: 'edit', source: 'auto', uri: 'viking://user/mlosun/memories/experiences/改旧.md', title: '改旧', timeMs },
    'sess-1',
  )
  assert.deepEqual(autoRow.badges, [{ text: '修改', tone: 'warning' }])
  assert.equal(autoRow.subtitle, '会话提交后自动抽取 · 经验')
  assert.equal(autoRow.end, '14:12')
  assert.equal(formatClock(timeMs), '14:12')
})

test('activity：没在会话侧边栏里打开时给提示，不报错', async () => {
  const { emit } = loadPlugin()
  const view = await emit('view.data', { view: 'activity', params: {}, locale: 'zh-CN' })
  assert.deepEqual(rowsOf(view), [])
  assert.deepEqual(emptyOf(view), {
    type: 'empty',
    title: '请在会话侧边栏里打开',
    description: '这个视图按当前会话显示 OpenViking 记忆的查、读、增、改、删',
    icon: 'info',
    actions: [{ id: 'search', label: '去搜索记忆', icon: 'search', primary: true, open: { view: 'search' } }],
  })
})

test('activity：本会话没有活动时给空状态和去搜索按钮', async () => {
  const { emit } = loadPlugin({ turns: [], fetch: () => ok([]) })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.deepEqual(view.scope, ['本会话'])
  assert.deepEqual(rowsOf(view), [])
  assert.deepEqual(blockOf(view, 'heading'), undefined)
  assert.deepEqual(emptyOf(view), {
    type: 'empty',
    title: '这个会话里还没有 OpenViking 活动',
    description: '让 agent 查或记记忆后，这里会出现',
    icon: 'clock',
    actions: [{ id: 'search', label: '去搜索记忆', icon: 'search', open: { view: 'search' } }],
  })
})

test('activity：合并本会话工具调用与会话提交后自动抽取的变更', async () => {
  const { emit, state } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.deepEqual(view.scope, ['本会话'])
  const heading = blockOf(view, 'heading')
  assert.deepEqual(heading, {
    type: 'heading',
    level: 2,
    icon: 'clock',
    text: '本会话活动',
    badges: [
      { text: '查询 1', tone: 'info' },
      { text: '读取 1', tone: 'info' },
      { text: '新增 1', tone: 'success' },
      { text: '修改 2', tone: 'warning' },
      { text: '删除 1', tone: 'danger' },
    ],
  })
  assert.deepEqual(rowsOf(view).map((r) => r.badges[0].text), ['新增', '修改', '删除', '修改', '读取', '查询'])
  assert.deepEqual(rowsOf(view).map((r) => r.id), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'])
  assert.equal(rowsOf(view)[0].subtitle, '会话提交后自动抽取 · 经验')
  assert.equal(rowsOf(view)[0].end.length, 5)
  assert.equal(rowsOf(view)[3].subtitle, 'openviking_edit · 实体')
  assert.equal(rowsOf(view)[3].end, '第 2 轮')
  assert.equal(rowsOf(view).filter((r) => r.icon !== undefined).length, 0)
  const stored = state.storage.get('activity:current')
  assert.equal(stored.sessionId, ACTIVITY_SESSION.id)
  assert.equal(stored.items.length, 6)
})

test('activity-detail：自动抽取的变更给快照 diff；读取给全文；过期给提示', async () => {
  const { emit } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  await emit('view.data', { view: 'activity', params: {}, locale: 'zh-CN', context: { session: ACTIVITY_SESSION } })
  const change = await emit('view.data', {
    view: 'activity-detail',
    params: { s: ACTIVITY_SESSION.id, id: 'a1' },
    locale: 'zh-CN',
  })
  assert.equal(change.title, '新经验')
  assert.deepEqual(change.badges, [{ text: '新增', tone: 'success' }])
  assert.equal(change.fields.some((f) => f.label === '来源' && f.value === '会话提交后自动抽取'), true)
  assert.equal(change.body.startsWith('```diff'), true)
  assert.equal(change.body.includes('+新内容'), true)
  const read = await emit('view.data', {
    view: 'activity-detail',
    params: { s: ACTIVITY_SESSION.id, id: 'a5' },
    locale: 'zh-CN',
  })
  assert.equal(read.title, '读到的记忆')
  assert.deepEqual(read.badges, [{ text: '读取', tone: 'info' }])
  assert.equal(read.fields.some((f) => f.label === '调用' && f.value === 'openviking_read'), true)
  assert.equal(read.body.includes('正文'), true)
  await assert.rejects(
    () => emit('view.data', { view: 'activity-detail', params: { s: ACTIVITY_SESSION.id, id: 'a99' }, locale: 'zh-CN' }),
    /这条活动记录已过期，请重新打开本会话活动/,
  )
  await assert.rejects(
    () => emit('view.data', { view: 'activity-detail', params: { s: 'other', id: 'a1' }, locale: 'zh-CN' }),
    /这条活动记录已过期，请重新打开本会话活动/,
  )
})


test('活动 / 搜索 / 总览 / 记忆树 顶部是同一组切换按钮，只有当前页那个是激活态（primary）', async () => {
  const { emit } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  const onClick = (view) => tabsOf(view).map((a) => [a.label, a.primary === true])
  const activity = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.deepEqual(onClick(activity), [
    ['活动', true],
    ['搜索', false],
    ['总览', false],
    ['记忆树', false],
  ])
  const search = await emit('view.data', { view: 'search', params: {}, locale: 'zh-CN' })
  assert.deepEqual(onClick(search), [
    ['活动', false],
    ['搜索', true],
    ['总览', false],
    ['记忆树', false],
  ])
  const overview = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(onClick(overview), [
    ['活动', false],
    ['搜索', false],
    ['总览', true],
    ['记忆树', false],
  ])
  const tree = await emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(onClick(tree), [
    ['活动', false],
    ['搜索', false],
    ['总览', false],
    ['记忆树', true],
  ])
  const results = await emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.deepEqual(onClick(results), [
    ['活动', false],
    ['搜索', true],
    ['总览', false],
    ['记忆树', false],
  ])
  for (const view of [activity, search, overview, tree, results]) {
    assert.deepEqual(
      tabsOf(view).map((a) => a.id),
      ['tab-activity', 'tab-search', 'tab-overview', 'tab-tree'],
    )
  }
})

test('activity：快照日志分页取（每页 100 条），避开 Kettu 256 KB 响应上限', async () => {
  const page0 = Array.from({ length: 100 }, (_, i) => ({
    oid: String(i).padStart(40, '0'),
    parents: [],
    committer: { time_seconds: 1798008000 - i },
    message: 'Update memories from session commit viking://user/mlosun/sessions/other',
  }))
  const page1 = [
    {
      oid: 'f'.repeat(40),
      parents: ['a'.repeat(40)],
      committer: { time_seconds: 1798007000 },
      message: `Update experience memories from session commit viking://user/mlosun/sessions/${OV_ACTIVITY_SESSION}/history/archive_001`,
    },
  ]
  const logUrls = []
  const fetch = (url) => {
    const path = url.replace('http://127.0.0.1:1933', '')
    if (path === '/api/v1/sessions') {
      return ok([
        {
          session_id: OV_ACTIVITY_SESSION,
          uri: `viking://user/mlosun/sessions/${OV_ACTIVITY_SESSION}`,
          mod_time: '2026-12-23T08:00:00Z',
        },
      ])
    }
    if (path === '/api/v1/sessions/history') {
      return ok({ text: 'Search "x": 1 matching line in 1 item' })
    }
    if (path.startsWith('/api/v1/snapshot/log?')) {
      logUrls.push(path)
      return path.includes('offset=100') ? ok(page1) : ok(page0)
    }
    if (path.startsWith('/api/v1/snapshot/diff-paths?')) {
      return ok({ changes: [{ uri: 'viking://user/mlosun/memories/experiences/旧改.md', change_type: 'modified' }] })
    }
    throw new Error(`unexpected fetch ${path}`)
  }
  const { emit } = loadPlugin({
    turns: [{ number: 1, agent: 'pi', user: '查一下记忆', assistant: '', tools: [] }],
    fetch,
  })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.equal(logUrls.length, 2)
  assert.equal(logUrls[0].includes('limit=100'), true)
  assert.equal(logUrls[0].includes('offset=0'), true)
  assert.equal(logUrls[1].includes('offset=100'), true)
  assert.deepEqual(rowsOf(view).map((r) => [r.badges[0].text, r.title]), [['修改', '旧改']])
})

test('activity-detail：查询给命中清单，工具 edit 给前后 diff', async () => {
  const { emit } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  const rows = rowsOf(view)
  const queryRow = rows.find((r) => r.badges[0].text === '查询')
  const editRow = rows.find((r) => r.subtitle === 'openviking_edit · 实体')
  const query = await emit('view.data', {
    view: 'activity-detail',
    params: queryRow.actions[0].open.params,
    locale: 'zh-CN',
  })
  assert.equal(query.badges[0].text, '查询')
  assert.equal(query.body.includes('viking://user/mlosun/memories/entities/kettu.md'), true)
  assert.equal(query.fields.some((f) => f.label === '调用' && f.value === 'openviking_search'), true)
  const edit = await emit('view.data', {
    view: 'activity-detail',
    params: editRow.actions[0].open.params,
    locale: 'zh-CN',
  })
  assert.equal(edit.badges[0].text, '修改')
  assert.equal(edit.body.includes('- 旧内容'), true)
  assert.equal(edit.body.includes('+ 新内容'), true)
})

test('activity：未匹配到 OV 会话时缓存 60 秒未命中，有新轮次再重试', async () => {
  const turns = [...ACTIVITY_TURNS]
  let sessionsListCalls = 0
  let historyCalls = 0
  const { emit, state } = loadPlugin({
    turns,
    fetch: (url) => {
      const path = url.replace('http://127.0.0.1:1933', '')
      if (path === '/api/v1/sessions') {
        sessionsListCalls += 1
        return ok([
          {
            session_id: 'ov-other',
            uri: 'viking://user/mlosun/sessions/ov-other',
            mod_time: '2026-12-23T08:00:00Z',
          },
        ])
      }
      if (path === '/api/v1/sessions/history') {
        historyCalls += 1
        return ok({ text: 'Search "x": No match' })
      }
      throw new Error(`unexpected fetch ${path}`)
    },
  })
  const ask = () =>
    emit('view.data', {
      view: 'activity',
      params: {},
      locale: 'zh-CN',
      context: { session: ACTIVITY_SESSION },
    })
  const first = await ask()
  assert.equal(rowsOf(first).length, 3)
  assert.equal(sessionsListCalls, 1)
  assert.equal(historyCalls, 2)
  assert.equal(state.storage.get('activity:match').miss, true)
  await ask()
  assert.equal(sessionsListCalls, 1)
  assert.equal(historyCalls, 2)
  turns.push({ number: 3, agent: 'pi', user: '新的一轮', assistant: '', tools: [] })
  await ask()
  assert.equal(sessionsListCalls, 2)
  assert.equal(historyCalls, 5)
})

test('activity：OV 侧出错时仍显示工具调用层，不整页报错', async () => {
  const { emit } = loadPlugin({
    turns: ACTIVITY_TURNS,
    fetch: (url) => {
      const path = url.replace('http://127.0.0.1:1933', '')
      if (path === '/api/v1/sessions') return { status: 500, headers: {}, body: '' }
      throw new Error(`unexpected fetch ${path}`)
    },
  })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.deepEqual(view.scope, ['本会话'])
  assert.deepEqual(blockOf(view, 'heading').badges, [
    { text: '查询 1', tone: 'info' },
    { text: '读取 1', tone: 'info' },
    { text: '修改 1', tone: 'warning' },
  ])
  assert.deepEqual(rowsOf(view).map((r) => r.badges[0].text), ['修改', '读取', '查询'])
})

test('activity-detail：切到别的会话后（context.session 变了）拒绝显示旧会话详情', async () => {
  const { emit } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  await assert.rejects(
    () =>
      emit('view.data', {
        view: 'activity-detail',
        params: { s: ACTIVITY_SESSION.id, id: 'a1' },
        locale: 'zh-CN',
        context: { session: { ...ACTIVITY_SESSION, id: '99999999-2222-4333-8444-555555555555' } },
      }),
    /这条活动记录已过期，请重新打开本会话活动/,
  )
  await assert.rejects(
    () =>
      emit('view.data', {
        view: 'activity-detail',
        params: { id: 'a1' },
        locale: 'zh-CN',
        context: { session: ACTIVITY_SESSION },
      }),
    /这条活动记录已过期，请重新打开本会话活动/,
  )
})

test('activity：空结果会清掉上一个会话的 activity:current', async () => {
  const { emit, state } = loadPlugin({ turns: ACTIVITY_TURNS, fetch: activityFetch() })
  await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  assert.ok(state.storage.has('activity:current'))
  const { emit: emitEmpty, state: stateEmpty } = loadPlugin({ turns: [], fetch: () => ok([]) })
  stateEmpty.storage.set('activity:current', state.storage.get('activity:current'))
  await emitEmpty('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: { ...ACTIVITY_SESSION, id: 'other-session' } },
  })
  assert.equal(stateEmpty.storage.has('activity:current'), false)
})

test('sessionProbes：有用户发言就只用用户发言，没有时才退回工具入参', () => {
  const { plugin } = loadPlugin()
  const { sessionProbes } = plugin.__internals
  const onlyOne = sessionProbes([
    { number: 1, agent: 'pi', user: '只有一条用户发言', assistant: '', tools: [toolCall('t:1', 'openviking_read', { uri: 'viking://x/a.md' })] },
  ])
  assert.deepEqual(onlyOne, ['只有一条用户发言'])
  const noUser = sessionProbes([
    { number: 1, agent: 'pi', user: '', assistant: '', tools: [toolCall('t:1', 'openviking_read', { uri: 'viking://x/a.md' })] },
  ])
  assert.equal(noUser.length, 1)
  assert.equal(noUser[0].startsWith('{'), true)
})

test('activity-detail：工具 write / remember / forget 各自的详情渲染', async () => {
  const turns = [
    {
      number: 1,
      agent: 'pi',
      user: '动手改',
      assistant: '',
      tools: [
        toolCall('t:1', 'openviking_write', { uri: 'viking://user/mlosun/memories/cases/new.md', mode: 'create', content: '新内容' }),
        toolCall('t:2', 'openviking_remember', { messages: [{ role: 'user', content: '记住这条结论' }] }),
        toolCall('t:3', 'openviking_forget', { uri: 'viking://user/mlosun/memories/cases/gone.md' }),
      ],
    },
  ]
  const { emit } = loadPlugin({ turns, fetch: () => ok([]) })
  const view = await emit('view.data', {
    view: 'activity',
    params: {},
    locale: 'zh-CN',
    context: { session: ACTIVITY_SESSION },
  })
  const rows = rowsOf(view)
  assert.deepEqual(rows.map((r) => r.badges[0].text), ['删除', '新增', '新增'])
  const detail = async (i) =>
    emit('view.data', {
      view: 'activity-detail',
      params: rows[i].actions[0].open.params,
      locale: 'zh-CN',
      context: { session: ACTIVITY_SESSION },
    })
  const remember = await detail(1)
  assert.equal(remember.body.includes('记住这条结论'), true)
  assert.equal(remember.body.includes('已提交后台抽取'), true)
  const forget = await detail(0)
  assert.equal(forget.body.includes('viking://user/mlosun/memories/cases/gone.md'), true)
  const write = await detail(2)
  assert.equal(write.badges[0].text, '新增')
  assert.equal(write.body.includes('新内容'), true)
})
