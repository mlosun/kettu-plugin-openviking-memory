import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function loadPlugin({ key = 'ov_key_test', url = 'http://127.0.0.1:1933', treeRoot = 'viking://~/memories', mentionScope = 'viking://~/memories', fetch = null } = {}) {
  const listeners = {}
  const calls = []
  const state = { storage: new Map(), status: [], key, url, treeRoot, mentionScope, fetch }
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
      if (name === 'network.fetch') {
        if (state.fetch) return state.fetch(args[0], args[1])
        throw new Error(`unexpected fetch ${args[0]}`)
      }
      if (name === 'status.set') {
        state.status.push(args[0])
        return null
      }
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

test('overviewRows：总览层级行（顶层 / 分组 / 树形缩进子项 + 计数徽标 + 行末条形图）', () => {
  const { plugin } = loadPlugin()
  const { total, rows } = plugin.__internals.overviewRows(STATS)
  assert.equal(total, 7173)
  assert.deepEqual(
    rows.map((r) => [
      r.title,
      r.end ?? '',
      (r.badges ?? []).map((b) => b.text).join(','),
      r.icon ?? '',
    ]),
    [
      ['记忆总数', '7173', '', 'database'],
      ['分类分布', '', '', 'tag'],
      ['　　├ 事件', '██████░░░░  59%', '4262', ''],
      ['　　├ 案例', '██░░░░░░░░  21%', '1489', ''],
      ['　　├ 实体', '█░░░░░░░░░  12%', '831', ''],
      ['　　├ 偏好', '█░░░░░░░░░   8%', '588', ''],
      ['　　└ 模式', '█░░░░░░░░░  <1%', '3', ''],
      ['冷热分布', '', '', 'chart'],
      ['　　├ 冷', '████████░░  82%', '5869', ''],
      ['　　├ 温', '██░░░░░░░░  18%', '1304', ''],
      ['　　└ 热', '░░░░░░░░░░   0%', '0', ''],
      ['长期未访问', '', '', 'clock'],
      ['　　├ 超过 7 天', '█████████░  90%', '6486', ''],
      ['　　└ 超过 30 天', '██████░░░░  62%', '4477', ''],
      ['最老记忆', '99.8 天前', '', 'calendar'],
    ],
  )
  assert.deepEqual(rows[2].badges, [{ text: '4262', tone: 'neutral' }])
  assert.equal(rows[2].subtitle, undefined)
})

test('shareBar：0 与极小的占比', () => {
  const { plugin } = loadPlugin()
  const { shareBar } = plugin.__internals
  assert.deepEqual(shareBar(0, 100), { bar: '░░░░░░░░░░', text: '0%' })
  assert.deepEqual(shareBar(1, 1000), { bar: '█░░░░░░░░░', text: '<1%' })
  assert.deepEqual(shareBar(5, 0), { bar: '░░░░░░░░░░', text: '0%' })
  assert.deepEqual(shareBar(100, 100), { bar: '██████████', text: '100%' })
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

test('view.data：search 表单（关键词+范围），底部按钮只有总览与记忆树', async () => {
  const { emit } = loadPlugin()
  const form = await emit('view.data', { view: 'search', params: {}, locale: 'zh-CN' })
  assert.deepEqual(
    form.fields.map((f) => [f.key, f.type]),
    [
      ['q', 'text'],
      ['scope', 'choice'],
    ],
  )
  assert.equal(form.fields[0].required, true)
  assert.deepEqual(
    form.fields[1].options.map((o) => o.value),
    ['all', 'memory', 'resource', 'skill'],
  )
  assert.equal(form.fields[1].value, 'all')
  assert.equal(form.submit.id, 'search')
  assert.deepEqual(
    form.actions.map((a) => [a.id, a.label]),
    [
      ['overview', '总览'],
      ['tree', '记忆树'],
    ],
  )
  assert.equal(
    await emit('view.data', { view: 'search-page', params: {}, locale: 'zh-CN' }),
    undefined,
  )
  assert.equal(await emit('view.data', { view: 'nope', params: {}, locale: 'zh-CN' }), undefined)
})

test('view.action：search 打开结果、空关键词报错、overview 与 tree 打开对应视图', async () => {
  const { emit } = loadPlugin()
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
})

// ---------- 搜索结果 ----------

test('view.data results：调用 /search/find、存结果、出四行', async () => {
  const { state, calls, emit } = loadPlugin({ fetch: () => ok(FIND) })
  const out = await emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(out.rows.length, 4)
  assert.deepEqual(out.scope, ['搜索「Kettu」', '全部'])
  assert.equal(out.rows[0].title, 'Kettu 插件开发与安装流程')
  assert.equal(out.rows[0].end, '0.81')
  assert.deepEqual(out.rows[0].actions[0].open, { view: 'memory', params: { id: 'r1' } })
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
  assert.deepEqual(empty.rows, [])
  assert.equal(empty.empty.title, '先输入关键词')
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
  assert.deepEqual(empty.rows, [])
  assert.deepEqual(empty.empty, { title: '没找到相关记忆', description: '换个关键词或范围试试' })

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
    assert.deepEqual(out.rows, [])
    assert.equal(out.empty.title, '查不到结果')
    assert.equal(out.empty.description, message)
    assert.equal(out.empty.description.includes('ov_key_test'), false)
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
  assert.deepEqual(out.rows, [])
  assert.deepEqual(out.empty, { title: '没找到相关记忆', description: '换个关键词或范围试试' })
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
  assert.equal(down.empty.description, '连不上 OpenViking，检查地址和网络后重试')

  const badUrl = loadPlugin({ url: 'ftp://example.com', fetch: () => ok(FIND) })
  const bad = await badUrl.emit('view.data', {
    view: 'results',
    params: { q: 'Kettu', scope: 'all' },
    locale: 'zh-CN',
  })
  assert.equal(bad.empty.description, 'OpenViking 地址填得不对，请到插件设置里改')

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
    unsaved.empty.description,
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
  const { state, calls, emit } = loadPlugin({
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
  assert.equal(root.rows.length, 3)
  const [dir, , file] = root.rows
  assert.equal(dir.title, 'cases')
  assert.equal(dir.icon, 'folder')
  assert.equal(dir.subtitle, '本目录为案例库 第二行')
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
  assert.deepEqual(sub.rows, [])
  assert.equal(sub.empty.title, '这个目录里没有内容')

  const failed = loadPlugin({ fetch: () => ({ status: 401, headers: {}, body: '' }) })
  const denied = await failed.emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(denied.rows, [])
  assert.equal(denied.empty.description, 'OpenViking key 不对或没权限，请到插件设置里改')
})

test('view.data tree：超长 uri（>200 字）改存短 id，memory 视图也能按 node 打开', async () => {
  const longUri = `viking://resources/${'长'.repeat(200)}/doc.md`
  const { state, emit } = loadPlugin({
    fetch: (url) => (url.includes('/content/read') ? ok('# 长文\n正文') : ok([{ uri: longUri, isDir: false, size: 10, abstract: '' }])),
  })
  const tree = await emit('view.data', { view: 'tree', params: {}, locale: 'zh-CN' })
  assert.deepEqual(tree.rows[0].actions[0].open, { view: 'memory', params: { node: 'abcd1234' } })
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

test('view.data overview：层级列表 + 行末条形图，设 status 行（同文案不重复）', async () => {
  const { state, emit } = loadPlugin({ fetch: () => ok(STATS) })
  const view = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(view.scope, ['记忆总览'])
  assert.equal(view.rows.length, 15)
  assert.equal(view.rows[0].title, '记忆总数')
  assert.equal(view.rows[0].end, '7173')
  assert.equal(view.rows[1].title, '分类分布')
  assert.equal(view.rows[2].title, '　　├ 事件')
  assert.equal(view.rows[2].end, '██████░░░░  59%')
  assert.deepEqual(view.rows[2].badges, [{ text: '4262', tone: 'neutral' }])
  assert.equal(view.body, undefined)
  assert.equal(view.fields, undefined)
  assert.deepEqual(state.status, ['记忆 7173 条'])
  await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(state.status, ['记忆 7173 条'])
})

test('view.data overview：接口出错给空状态和文案', async () => {
  const { emit } = loadPlugin({ fetch: () => ({ status: 401, headers: {}, body: '' }) })
  const view = await emit('view.data', { view: 'overview', params: {}, locale: 'zh-CN' })
  assert.deepEqual(view.rows, [])
  assert.deepEqual(view.empty, {
    title: '查不到总览',
    description: 'OpenViking key 不对或没权限，请到插件设置里改',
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
  assert.deepEqual(tree.rows, [])
  assert.deepEqual(tree.empty, {
    title: '这个目录记录已过期',
    description: '请重新打开记忆树',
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
  assert.equal(ext.script, './sh.kettu/main.js')
  assert.deepEqual(ext.permissions, ['network.custom', 'prompt.attach'])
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
      ['search', 'form', true, false],
      ['results', 'list', false, false],
      ['tree', 'list', false, false],
      ['memory', 'detail', false, false],
      ['overview', 'list', false, false],
    ],
  )
  assert.equal(ext.views[0].title['zh-CN'], 'OpenViking 记忆')
  assert.equal(ext.views.filter((v) => v.page === true).length, 0)
  assert.deepEqual(ext.mentions.map((m) => [m.id, m.icon]), [['memories', 'database']])
  assert.equal(ext.tools, undefined)
  assert.equal(ext.actions, undefined)
})
