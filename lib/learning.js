'use strict'
// AI 学习时间：看本机前台窗口标题里有没有“AI 相关”的东西（视频、公众号、ComfyUI、AIGC 工具…），
// 只存文字（标题 + 秒数 + 次数），不截图、不存任何图片。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { CATALOG } = require('./ai-catalog')

const PS_SCRIPT = path.join(__dirname, 'foreground.ps1')
const SAMPLE_GAP_MS = 60 * 1000
const IDLE_LIMIT_S = 180
const MAX_TITLE = 120

// AI 相关关键词：中英文，含 AIGC / 绘图 / 视频生成这类
const AI_RE = new RegExp([
  '\\bAI\\b', '\\bAGI\\b', '\\bLLM\\b', '\\bGPT\\b', 'ChatGPT', 'OpenAI', 'Claude', 'Gemini', 'Copilot', 'Cursor', 'Codex',
  'Midjourney', 'Stable\\s?Diffusion', 'ComfyUI', 'LoRA', 'ControlNet', 'SDXL', 'Flux', 'DALL', 'Sora',
  'DeepSeek', 'Ollama', 'LangChain', '\\bMCP\\b', '\\bRAG\\b', 'Embedding', 'Vector',
  'AIGC', '人工智能', '大模型', '模型训练', '机器学习', '深度学习', '神经网络', '强化学习', '微调', '推理模型',
  '智能体', '数字人', '多模态', '具身智能', '生成式', '提示词', '知识库', '向量库',
  '文生图', '图生图', '文生视频', '图生视频', '生成图', '生成视频', '配音', '语音克隆', '换脸', '\\bTTS\\b',
  '豆包', '通义', '千问', '文心', '智谱', '元宝', 'Kimi', '混元',
  '即梦', '可灵', '海螺', '剪映', '具身',
].join('|'), 'i')

// 这些窗口不算（本挂件自己、无关词）
const SKIP_RE = /(用量罗盘|usage-compass|deepseek-harness|DeepSeek Harness)/i

const SOURCE_RULES = [
  { source: 'bilibili', label: 'B 站', re: /(哔哩哔哩|bilibili|b23\.tv)/i },
  { source: 'wechat', label: '公众号', re: /(微信|wechat|mp\.weixin\.qq\.com|公众号)/i },
  { source: 'xhs', label: '小红书', re: /(小红书|xhs)/i },
  { source: 'zhihu', label: '知乎', re: /(知乎|zhihu)/i },
  { source: 'youtube', label: 'YouTube', re: /(youtube)/i },
  { source: 'comfy', label: 'ComfyUI', re: /(comfyui|工作流)/i },
]

// 这些进程本身就是 AI 软件（本地不一定记 token），按前台窗口时间统计“使用时长”
// 注意：ProcessName 不带 .exe（"Trae CN" / "Qoder CN"），匹配前统一去掉扩展名
const APP_PROCS = [
  { re: /^deepseek harness$/i, id: 'dsh', label: 'DeepSeek Harness' },
  { re: /^trae(\s*c[nm])?$/i, id: 'trae', label: 'Trae' },
  { re: /^workbuddy$/i, id: 'workbuddy', label: 'WorkBuddy' },
  { re: /^comfyui/i, id: 'comfyui', label: 'ComfyUI' },
  { re: /^kimi$/i, id: 'kimi', label: 'Kimi' },
  { re: /^qoder(\s*c[nm])?$/i, id: 'qoder', label: 'Qoder' },
  { re: /^(cursor|windsurf|cline)$/i, id: 'cursor', label: 'Cursor' },
  { re: /^(claude|chatgpt|gemini|copilot)$/i, id: 'chatdesk', label: 'AI 桌面版' },
  { re: /^(lm\s*studio|lmstudio)$/i, id: 'lmstudio', label: 'LM Studio' },
  { re: /^ollama$/i, id: 'ollama', label: 'Ollama' },
  { re: /^(cherry\s*studio|cherrystudio)$/i, id: 'cherry', label: 'Cherry Studio' },
  { re: /^chatbox$/i, id: 'chatbox', label: 'Chatbox' },
  { re: /^codebuddy$/i, id: 'codebuddy', label: 'CodeBuddy' },
]

// 名录里的 AI 软件进程也一并认（桌面聊天、IDE、本地跑模型的都算）
const AI_KINDS = new Set(['chat', 'ide', 'cli', 'local', 'image', 'video', 'audio', 'search', 'agent'])
const _procSeen = new Set(APP_PROCS.map(a => a.re.source))
for (const c of CATALOG) {
  if (!AI_KINDS.has(c.kind)) continue
  for (const raw of c.procs) {
    const name = String(raw).trim()
    if (name.length < 3) continue
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, m => '\\' + m).replace(/ /g, '\\s+')
    const src = '^' + esc + '$'
    if (_procSeen.has(src)) continue
    _procSeen.add(src)
    APP_PROCS.push({ re: new RegExp(src, 'i'), id: c.id, label: c.label })
  }
}

function baseName(proc) {
  return String(proc || '').trim().replace(/\.exe$/i, '')
}

function appOf(proc) {
  const name = baseName(proc)
  if (!name) return null
  for (const app of APP_PROCS) if (app.re.test(name)) return app
  return null
}

function sourceOf(title, proc) {
  const hay = `${title} ${proc || ''}`
  for (const rule of SOURCE_RULES) if (rule.re.test(hay)) return rule
  if (/(msedge|chrome|firefox)/i.test(proc || '')) return { source: 'web', label: '网页' }
  if (/(potplayer|mpv|vlc|mpc)/i.test(proc || '')) return { source: 'video', label: '本机播放器' }
  return { source: 'app', label: '软件窗口' }
}

function dayKeyOf(ts) {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function addDays(key, delta) {
  const d = new Date(`${key}T00:00:00`)
  d.setDate(d.getDate() + delta)
  return dayKeyOf(d.getTime())
}

function mergeSpanList(list, gapMs) {
  const sorted = []
  for (const s of list || []) {
    if (!s || !(s[1] > s[0])) continue
    sorted.push([Number(s[0]), Number(s[1])])
  }
  sorted.sort((a, b) => a[0] - b[0])
  const out = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s[0] - last[1] <= (gapMs || 60000)) {
      if (s[1] > last[1]) last[1] = s[1]
    } else out.push([s[0], s[1]])
  }
  return out
}

function spanSeconds (list) {
  let total = 0
  for (const s of list || []) total += Math.max(0, s[1] - s[0])
  return Math.round(total / 1000)
}

// 把一段区间按本地午夜切开，避免跨夜的会话算错天
function splitSpanByDay (from, to) {
  const parts = []
  let cursor = from
  let guard = 0
  while (cursor < to && guard < 1000) {
    guard += 1
    const d = new Date(cursor)
    const dayEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
    const clipEnd = Math.min(to, dayEnd)
    if (clipEnd > cursor) parts.push([dayKeyOf(cursor), [cursor, clipEnd]])
    cursor = clipEnd
  }
  return parts
}

function emptyBook() {
  return { version: 1, updatedAt: 0, days: {} }
}

class Learning {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'learning.json')
    this.book = null
    this.lastSampleAt = 0
    this.lastTitle = ''
    this.lastSource = ''
    this.sampling = false
    this.lastRunAt = 0
    this.extraApps = []
    this.saveSoon = false
  }

  load() {
    if (this.book) return this.book
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (raw && raw.version === 1 && raw.days) { this.book = raw; return raw }
    } catch (err) { /* 首次运行 */ }
    this.book = emptyBook()
    return this.book
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(this.book))
      fs.renameSync(tmp, this.file)
    } catch (err) { /* 写不了就算了，别拖垮采集器 */ }
  }

  sample() {
    return new Promise((resolve) => {
      let done = false
      const finish = (value) => { if (!done) { done = true; resolve(value) } }
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS_SCRIPT], {
        windowsHide: true,
        timeout: 9000,
      })
      let out = ''
      child.stdout.on('data', (c) => { out += c })
      child.on('error', () => finish(null))
      child.on('close', () => {
        try { finish(JSON.parse(out.trim())) } catch (err) { finish(null) }
      })
    })
  }

  // 单纯“软件打开的时间”：每 60 秒抓一次进程列表，同一个进程连续开着就累加；休眠/锁屏（idle > 5 分钟）不算
  recordRuntime(sample, now) {
    const procs = Array.isArray(sample.procs) ? sample.procs : []
    const gap = this.lastRunAt ? Math.min(180, Math.round((now - this.lastRunAt) / 1000)) : 0
    const idle = Number(sample.idleSeconds) || 0
    this.lastRunAt = now
    if (!gap || idle > 300 || !procs.length) return
    const book = this.load()
    let changed = false
    const parts = splitSpanByDay(now - gap * 1000, now)
    for (const app of this.apps()) {
      if (!procs.some((name) => app.re.test(baseName(name)))) continue
      for (const [key, span] of parts) {
        let day = book.days[key]
        if (!day) { day = { seconds: 0, items: {} }; book.days[key] = day }
        day.run = day.run || {}
        day.runSpans = day.runSpans || {}
        const rec = day.run[app.id] || { id: app.id, label: app.label, seconds: 0 }
        rec.seconds += Math.round((span[1] - span[0]) / 1000)
        day.run[app.id] = rec
        day.runSpans[app.id] = mergeSpanList((day.runSpans[app.id] || []).concat([span]), 120000)
        changed = true
      }
    }
    if (changed) {
      book.updatedAt = now
      this.save()
    }
  }

  apps() {
    return this.extraApps.length ? APP_PROCS.concat(this.extraApps) : APP_PROCS
  }

  // 用户可以自己往里加软件：<data>/watch.json = { "apps": [ { "id": "workbuddy", "label": "WorkBuddy", "match": "workbuddy" } ] }
  // 用户可以自己往里加软件：<data>/watch.json = { "apps": [ { "id": "workbuddy", "label": "WorkBuddy", "match": "workbuddy" } ] }
  setExtraApps(list) {
    this.extraApps = []
    for (const item of Array.isArray(list) ? list : []) {
      const id = String((item && item.id) || '').trim()
      const match = String((item && (item.match || item.proc || item.process)) || '').trim()
      if (!id || !match) continue
      let re
      try { re = new RegExp('^' + match.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&') + '$', 'i') } catch (err) { continue }
      this.extraApps.push({ re, id, label: String((item && item.label) || id) })
    }
    return this.extraApps.length
  }

  record(sample, now) {
    if (!sample) return false
    // ① 打开时长：进程还活着就算（电脑有人在用、没锁屏）
    this.recordRuntime(sample, now)
    if (!sample.title) return false
    const rawTitle = String(sample.title).trim()
    // 窗口标题里出现替换符/私用区字符 = 编码坏了，宁可不记也别把乱码写进记录
    if (/[\uFFFD\uE000-\uF8FF]/.test(rawTitle)) return false
    const title = rawTitle.slice(0, MAX_TITLE)
    if (!title || SKIP_RE.test(title)) return false
    if (Number(sample.idleSeconds) > IDLE_LIMIT_S) return false

    const book = this.load()
    const key = dayKeyOf(now)
    const gap = now - this.lastSampleAt
    const delta = this.lastSampleAt && gap <= SAMPLE_GAP_MS * 2 ? Math.min(60, Math.round(gap / 1000)) : 30
    let changed = false
    let day = book.days[key]

    // ① 不管标题里有没有 AI 字样，只要前台是这些 AI 软件，就算它的使用时间
    const app = appOf(sample.process)
    if (app) {
      if (!day) { day = { seconds: 0, items: {} }; book.days[key] = day }
      day.apps = day.apps || {}
      const rec = day.apps[app.id] || { id: app.id, label: app.label, seconds: 0, count: 0, lastAt: 0 }
      rec.seconds += delta
      rec.count += 1
      rec.lastAt = now
      day.apps[app.id] = rec
      if (!book.appsSince) book.appsSince = now
      changed = true
    }

    // ② 标题命中 AI 关键词，记成“AI 学习”
    if (AI_RE.test(title)) {
      if (!day) { day = { seconds: 0, items: {} }; book.days[key] = day }
      const source = sourceOf(title, sample.process)
      // 连续同标题：只累积秒数，不重复记条目
      day.seconds += delta
      const itemKey = source.source + '|' + title
      const item = day.items[itemKey] || { title, source: source.source, label: source.label, seconds: 0, count: 0, firstAt: now, lastAt: now }
      item.seconds += delta
      item.count += 1
      item.lastAt = now
      day.items[itemKey] = item
      this.lastTitle = title
      this.lastSource = source.source
      changed = true
    }

    if (changed) {
      book.updatedAt = now
      this.save()
    }
    return changed
  }

  async maybeSample() {
    const now = Date.now()
    if (this.sampling || now - this.lastSampleAt < SAMPLE_GAP_MS) return
    this.sampling = true
    try {
      const sample = await this.sample()
      if (sample && this.record(sample, now)) this.lastSampleAt = now
      else if (sample) this.lastSampleAt = now
    } finally {
      this.sampling = false
    }
  }

  // 从历史日志补录某个 AI 软件的使用时间（按天），同一天取「已有」和「日志推算」的较大值，避免重复累加
  addAppHistory(id, label, byDay, countByDay) {
    const book = this.load()
    book.backfilled = book.backfilled || {}
    if (book.backfilled[id]) return 0
    let added = 0
    for (const [key, seconds] of Object.entries(byDay || {})) {
      if (!(seconds > 0)) continue
      const day = book.days[key] || { seconds: 0, items: {} }
      book.days[key] = day
      day.apps = day.apps || {}
      const rec = day.apps[id] || { id, label, seconds: 0, count: 0, lastAt: 0 }
      if (seconds > rec.seconds) {
        added += seconds - rec.seconds
        rec.seconds = seconds
      }
      rec.count = Math.max(rec.count, (countByDay || {})[key] || 0)
      day.apps[id] = rec
    }
    book.backfilled[id] = Date.now()
    if (added > 0) {
      book.updatedAt = Date.now()
      this.save()
    }
    return added
  }

  // 对话记录推算的时间（WorkBuddy 这种手机/电脑同步、本地只存会话起止时间的工具）
  addChatHistory(id, label, byDay, countByDay) {
    const book = this.load()
    book.backfilled = book.backfilled || {}
    let added = 0
    for (const [key, seconds] of Object.entries(byDay || {})) {
      if (!(seconds > 0)) continue
      const day = book.days[key] || { seconds: 0, items: {} }
      book.days[key] = day
      day.chat = day.chat || {}
      const rec = day.chat[id] || { id, label, seconds: 0, count: 0 }
      if (seconds > rec.seconds) { added += seconds - rec.seconds; rec.seconds = seconds }
      rec.count = Math.max(rec.count, (countByDay || {})[key] || 0)
      day.chat[id] = rec
    }
    book.backfilled['chat:' + id] = Date.now()
    if (added > 0) { book.updatedAt = Date.now(); this.save() }
    return added
  }

  // 打开时间的历史补录（Trae/Qoder/WorkBuddy 这些自己写日志的），同一天取较大值
  addRunHistory (id, label, byDay, countByDay, spans) {
    if (!byDay) return 0
    const book = this.load()
    let added = 0
    for (const [key, seconds] of Object.entries(byDay)) {
      if (!(seconds > 0)) continue
      const day = book.days[key] || { seconds: 0, items: {} }
      book.days[key] = day
      day.run = day.run || {}
      const rec = day.run[id] || { id, label, seconds: 0, count: 0 }
      if (seconds > rec.seconds) { added += seconds - rec.seconds; rec.seconds = Math.round(seconds) }
      rec.count = Math.max(rec.count || 0, (countByDay || {})[key] || 0)
      day.run[id] = rec
    }
    // 有原始区间就存下来：跨软件求并集靠它，否则只能把各软件秒数相加，会超过 24 小时
    for (const span of Array.isArray(spans) ? spans : []) {
      for (const [key, part] of splitSpanByDay(Number(span[0]), Number(span[1]))) {
        const day = book.days[key] || { seconds: 0, items: {} }
        book.days[key] = day
        day.runSpans = day.runSpans || {}
        day.runSpans[id] = mergeSpanList((day.runSpans[id] || []).concat([part]), 60000)
      }
    }
    book.updatedAt = Date.now()
    this.save()
    return added
  }

  // 从浏览器历史补录 AI 学习时间（按天），同一天取「已有」和「历史」的较大值，避免和实时采样重复累加
  addLearningHistory(byDay) {
    const book = this.load()
    book.backfilled = book.backfilled || {}
    if (book.backfilled.learnHistory) return 0
    let added = 0
    for (const [key, seconds] of Object.entries(byDay || {})) {
      if (!(seconds > 0)) continue
      const day = book.days[key] || { seconds: 0, items: {} }
      book.days[key] = day
      if (seconds > (day.seconds || 0)) {
        added += seconds - (day.seconds || 0)
        day.seconds = seconds
        day.historyOnly = true
      }
    }
    book.backfilled.learnHistory = Date.now()
    if (added > 0) { book.updatedAt = Date.now(); this.save() }
    return added
  }

  summary(now = Date.now(), opts = {}) {
    const book = this.load()
    const today = dayKeyOf(now)
    const weekFrom = addDays(today, -6)
    const days = []
    // 日期范围：从装机那天算起（opts.from），默认最近 14 天
    const from = (opts.from && opts.from < today) ? opts.from : addDays(today, -13)
    let weekSeconds = 0
    let totalSeconds = 0
    for (const [key, day] of Object.entries(book.days)) {
      if (key < from) continue
      totalSeconds += day.seconds || 0
      if (key >= weekFrom) weekSeconds += day.seconds || 0
    }
    // 打开时间：同一时刻只算一次（跨软件并集），单日最多 24 小时
    const openByDay = {}
    let openTotal = 0
    let openWeek = 0
    for (const [key, day] of Object.entries(book.days)) {
      const all = []
      for (const list of Object.values(day.runSpans || {})) for (const sp of list || []) all.push(sp)
      // 并集是主口径；若某个软件的区间没采全，至少不低于它自己单开的时长
      let unionSec = 0
      if (all.length) unionSec = spanSeconds(mergeSpanList(all, 1000))
      let maxApp = 0
      for (const rec of Object.values(day.run || {})) maxApp = Math.max(maxApp, Math.round(Number(rec.seconds) || 0))
      const sec = Math.min(86400, Math.max(unionSec, maxApp))
      openByDay[key] = sec
      if (key >= from) openTotal += sec
      if (key >= weekFrom) openWeek += sec
    }
    for (let key = from; key <= today; key = addDays(key, 1)) {
      const day = book.days[key] || { seconds: 0, items: {} }
      days.push({ date: key, seconds: day.seconds || 0, openSeconds: openByDay[key] || 0, apps: day.apps || {}, run: day.run || {}, chat: day.chat || {} })
    }
    const todayDay = book.days[today] || { seconds: 0, items: {} }

    // AI 软件前台时间（Trae / Qoder / Cursor …），从开始记录那天起累计
    const appTotals = {}
    let appWeek = {}
    for (const [key, day] of Object.entries(book.days)) {
      for (const [id, rec] of Object.entries(day.apps || {})) {
        const t = appTotals[id] || { id, label: rec.label, seconds: 0, count: 0 }
        t.seconds += rec.seconds
        t.count += rec.count
        appTotals[id] = t
        if (key >= weekFrom) {
          const w = appWeek[id] || { id, label: rec.label, seconds: 0 }
          w.seconds += rec.seconds
          appWeek[id] = w
        }
      }
    }
    const appsToday = Object.values(todayDay.apps || {})
      .sort((a, b) => b.seconds - a.seconds)
      .map((x) => ({ id: x.id, label: x.label, seconds: x.seconds, count: x.count }))
    const apps = Object.values(appTotals)
      .sort((a, b) => b.seconds - a.seconds)
      .map((x) => ({ id: x.id, label: x.label, seconds: x.seconds, count: x.count, weekSeconds: (appWeek[x.id] || {}).seconds || 0 }))

    // 打开时长（进程开着的时间）与对话记录推算的时长
    const sumByKind = (kind) => {
      const total = {}
      let todayTotal = {}
      for (const [key, day] of Object.entries(book.days)) {
        for (const [id, rec] of Object.entries(day[kind] || {})) {
          const t = total[id] || { id, label: rec.label, seconds: 0, count: 0 }
          t.seconds += rec.seconds || 0
          t.count += rec.count || 0
          total[id] = t
          if (key >= weekFrom) {
            const wReal = todayTotal[id] || { id, label: rec.label, weekSeconds: 0 }
            wReal.weekSeconds += rec.seconds || 0
            todayTotal[id] = wReal
          }
        }
      }
      const list = Object.values(total)
        .sort((a, b) => b.seconds - a.seconds)
        .map((x) => ({ id: x.id, label: x.label, seconds: Math.round(x.seconds), count: x.count, weekSeconds: Math.round((todayTotal[x.id] || {}).weekSeconds || 0) }))
      const todayList = Object.values((book.days[today] || {})[kind] || {})
        .sort((a, b) => b.seconds - a.seconds)
        .map((x) => ({ id: x.id, label: x.label, seconds: Math.round(x.seconds), count: x.count || 0 }))
      return { list, todayList }
    }
    const runs = sumByKind('run')
    const chats = sumByKind('chat')

    const items = Object.values(todayDay.items || {})
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 6)
      .map((x) => ({ title: x.title, source: x.source, label: x.label, at: x.lastAt, seconds: x.seconds, count: x.count }))
    return {
      today,
      todaySeconds: todayDay.seconds || 0,
      weekSeconds,
      totalSeconds,
      days,
      items,
      apps,
      appsToday,
      runs: runs.list,
      runsToday: runs.todayList,
      openTotal,
      openWeek,
      openToday: openByDay[today] || 0,
      chats: chats.list,
      chatsToday: chats.todayList,
      appsSince: book.appsSince || 0,
      sampledAt: book.updatedAt || 0,
      scanAt: this.lastSampleAt || 0,
      note: '只看这台电脑的前台窗口标题（浏览器 / B 站 / 公众号 / ComfyUI 等），手机上的看不到；文中出现 AI 相关字眼才算，不截图、只存文字。',
    }
  }
}

module.exports = { Learning, dayKeyOf }
