'use strict'

// 用量罗盘 · 采集器
// 职责：扫这台机器上所有能读到的 AI 工具用量 → 合成 snapshot.json 给挂件显示。
// 口径：
//   token = 输入 + 输出 + 缓存读 + 缓存写 + 推理（全部算"消耗"）
//   API 价 = token × 各家公开标价（lib/pricing.js），只用来估算"按 API 调会花多少"，不是账单
//   时长 = 事件时间按"间隔 > 5 分钟断开"合并成活跃区间，跨工具先合并再按天切

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const zlib = require('node:zlib')

const pricebook = require('./lib/pricebook')
const { discover, exists, HOME, APPDATA, LOCAL, DSH_HOME } = require('./lib/discovery')
const { Learning } = require('./lib/learning')
const { qoderActivity } = require('./lib/qoderlog')
const { installDayOf } = require('./lib/install')
const usageCredits = require('./lib/credits')
const manualUsage = require('./lib/manual')

let WORKBUDDY = null

const GAP_MINUTES = 5
const DAYS_SHOWN = 14
const DISCOVERY_TTL_MS = 10 * 60 * 1000

// ---------- 参数 ----------
function parseArgs(argv) {
  const out = { out: null, dir: null, interval: 5000, once: false }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--out') out.out = argv[++i]
    else if (a === '--dir') out.dir = argv[++i]
    else if (a === '--interval') out.interval = Number(argv[++i]) || 5000
    else if (a === '--once') out.once = true
  }
  if (!out.out) out.out = path.join(os.tmpdir(), 'usage-compass-snapshot.json')
  if (!out.dir) out.dir = path.dirname(out.out)
  return out
}
const APP_VERSION = (() => { try { return require('./package.json').version || '' } catch { return '' } })()
const ARGS = parseArgs(process.argv)
const LEARNING = new Learning(ARGS.dir)

// 用户可以自己加软件：<data>/watch.json = { "apps": [ { "id": "workbuddy", "label": "WorkBuddy", "match": "workbuddy" } ] }
try {
  const watchFile = path.join(ARGS.dir, 'watch.json')
  if (fs.existsSync(watchFile)) {
    const cfg = JSON.parse(fs.readFileSync(watchFile, 'utf8'))
    const n = LEARNING.setExtraApps(cfg && cfg.apps)
    if (n) log('watch.json 额外监控', n + ' 个进程')
  }
} catch (err) { log('watch.json 读取失败', err.message) }

// WorkBuddy（手机/电脑同步）：本地只有会话起止时间，按对话记录推算使用时长
try {
  const { workbuddyActivity } = require('./lib/workbuddy')
  const w = workbuddyActivity()
  WORKBUDDY = w
  if (w.available) {
    const added = LEARNING.addChatHistory('workbuddy', 'WorkBuddy', w.byDay, w.countByDay)
    if (added > 0) log('WorkBuddy 对话记录补录', Math.round(added / 60) + ' 分钟', 'sessions=' + w.sessions)
    if (w.credits > 0) log('WorkBuddy 积分', w.credits)
  } else {
    log('WorkBuddy 跳过', w.note)
  }
} catch (err) { log('WorkBuddy 补录失败', err.message) }

// Qoder 本地不写 token，但有带时间戳的日志：首次运行时把历史使用时间补录进来
try {
  const q = qoderActivity()
  const added = LEARNING.addAppHistory('qoder', 'Qoder', q.byDay, q.countByDay)
  if (added > 0) log('Qoder 历史补录', Math.round(added / 60) + ' 分钟', 'files=' + q.files, 'events=' + q.events)
} catch (err) { log('Qoder 历史补录失败', err.message) }

// 首次运行时用浏览器历史（Edge/Chrome）补录 AI 学习时间：只挑标题/网址里带 AI 关键词的访问
try {
  const { parseBrowser, BROWSERS } = require('./lib/history')
  const byDay = {}
  for (const b of BROWSERS) {
    const r = parseBrowser(b, {})
    if (!r.available) { log('浏览器历史跳过', b.id, r.note); continue }
    for (const [key, day] of r.days) byDay[key] = Math.max(byDay[key] || 0, day.seconds || 0)
  }
  const added = LEARNING.addLearningHistory(byDay)
  if (added > 0) log('AI 学习历史补录', Math.round(added / 60) + ' 分钟')
} catch (err) { log('浏览器历史补录失败', err.message) }

// 打开时间的历史补录：软件自己写日志的，用日志时间戳还原「那天软件开着」的时段（Trae/Qoder/WorkBuddy）
try {
  const { backfill } = require('./lib/applog')
  const list = backfill(ARGS.dir)
  for (const item of list) {
    const added = LEARNING.addRunHistory(item.id, item.label, item.byDay, item.countByDay, item.spans)
    if (added > 0) log('打开时间补录', item.label, Math.round(added / 60) + ' 分钟')
  }
  if (!list.length) log('打开时间补录：没有可用的软件日志')
} catch (err) { log('打开时间补录失败', err.message) }

// ---------- 小工具 ----------
function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
function emptyTokens() { return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 } }
function addTokens(a, b) {
  a.input += num(b.input); a.output += num(b.output); a.cacheRead += num(b.cacheRead)
  a.cacheWrite += num(b.cacheWrite); a.reasoning += num(b.reasoning); return a
}
function tokTotal(t) { return num(t.input) + num(t.output) + num(t.cacheRead) + num(t.cacheWrite) + num(t.reasoning) }
function dayKey(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function dayStart(key) { return new Date(`${key}T00:00:00`).getTime() }
function addDays(key, n) { const d = new Date(dayStart(key)); d.setDate(d.getDate() + n); return dayKey(d.getTime()) }
const JSON_CACHE = new Map()
function readJson(file) {
  try {
    const st = fs.statSync(file)
    const hit = JSON_CACHE.get(file)
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.data
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    JSON_CACHE.set(file, { size: st.size, mtimeMs: st.mtimeMs, data })
    return data
  } catch { return null }
}
function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp'
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8')
  fs.renameSync(tmp, file)
}
function log(...a) { try { console.log(new Date().toISOString(), ...a) } catch {} }

// ---------- 价目簿：官方定价 + 生效日期 + 峰谷价 ----------
let BOOK = null
let refreshing = false
const PEAK_FALLBACK = { byDate: new Map(), overall: 0.126 }
const observedModels = new Set()

function ledgerHolidays() {
  try {
    const l = readJson(path.join(DSH_HOME, 'storages', 'cost-meter', 'ledger.json'))
    const h = l && l.config && l.config.peakHolidays
    return Array.isArray(h) ? h : []
  } catch { return [] }
}
function book() {
  if (!BOOK) BOOK = pricebook.load(ARGS.dir) || pricebook.seed(ledgerHolidays())
  return BOOK
}
// 联网核对价目：后台跑，不阻塞快照；失败就继续用上一次的价
async function refreshPrices(force) {
  if (refreshing) return
  refreshing = true
  try {
    const r = await pricebook.refresh(ARGS.dir, { holidays: book().peak ? book().peak.holidays : [], models: [...observedModels] })
    BOOK = r.book
    if (r.errors && r.errors.length) log('价目核对有失败项：', r.errors.join(' | '))
    else log('价目已核对', 'changes=', r.changed, 'fx=', BOOK.fx.value)
  } catch (e) { log('价目核对失败', e.message) } finally { refreshing = false }
}

// 该事件落在官方 peak 时段吗？是就记进 peakTokens（用于峰谷价按比例算）
function peakCount(day, ts, tokens) {
  const n = tokTotal(tokens)
  day.seenTokens = (day.seenTokens || 0) + n
  try { if (pricebook.isPeakTs(ts, book().peak)) day.peakTokens = (day.peakTokens || 0) + n } catch {}
}
// 某天某工具的高峰 token 占比：有逐事件数据就用真实的，没有就用 DSH 账本的小时分布估
function ratioOfDay(d, k) {
  if (d && d.seenTokens > 0) return (d.peakTokens || 0) / d.seenTokens
  const rec = PEAK_FALLBACK.byDate.get(k)
  if (rec) return rec.t > 0 ? rec.p / rec.t : 0
  return PEAK_FALLBACK.overall
}
// 按“当天生效价 + 当天峰谷比例”算一天一个工具的费用
function costOfToolDay(k, td) {
  let cny = 0
  const perModel = new Map()
  if (!td || !td.models) return { cny, perModel }
  const ratio = ratioOfDay(td, k)
  const fx = book().fx.value
  // Command Code 每次调用自带 costUsd（工具自己按当时的价算的实际花费）：
  // 有记录就按记录折算人民币；没有记录的模型（或老记录）才退回公开 API 价估算。
  const preferRecorded = td.id === 'command-code'
  for (const [mk, m] of td.models) {
    const q = pricebook.quote(book(), m.model, m.tokens, k, ratio)
    const rec = preferRecorded ? num(m.recordedUsd) : 0
    const useCny = rec > 0 ? rec * fx : q.cny
    const qq = Object.assign({}, q, { cny: useCny, recorded: rec > 0 })
    cny += useCny
    perModel.set(mk, qq)
  }
  return { cny, perModel }
}

// ---------- zstd 多帧解压（DSH 会话是拼接帧） ----------
function decodeFrames(buf) {
  const chunks = []
  let pos = 0
  while (pos < buf.length) {
    const r = zlib.zstdDecompressSync(buf.subarray(pos), { info: true })
    chunks.push(r.buffer)
    const used = r.engine && r.engine.bytesWritten
    if (!used || used <= 0) break
    pos += used
  }
  return Buffer.concat(chunks).toString('utf8')
}

// ---------- 活跃区间 ----------
function mergeTimes(times) {
  const list = times.filter(Number.isFinite).sort((a, b) => a - b)
  const spans = []
  let start = null, prev = null
  const gap = GAP_MINUTES * 60 * 1000
  for (const t of list) {
    if (start === null) { start = t; prev = t; continue }
    if (t - prev > gap) { spans.push([start, prev]); start = t }
    prev = Math.max(prev, t)
  }
  if (start !== null) spans.push([start, prev])
  return spans
}
function mergeSpans(spans) {
  const list = spans.filter(s => Array.isArray(s) && s[1] >= s[0]).sort((a, b) => a[0] - b[0])
  const out = []
  for (const s of list) {
    const last = out[out.length - 1]
    if (!last || s[0] > last[1] + GAP_MINUTES * 60 * 1000) out.push([s[0], s[1]])
    else last[1] = Math.max(last[1], s[1])
  }
  return out
}
function spansToDayMap(spans) {
  const m = new Map()
  for (const [a, b] of spans) {
    let cur = a
    while (cur <= b) {
      const key = dayKey(cur)
      const end = Math.min(b, dayStart(addDays(key, 1)) - 1)
      m.set(key, (m.get(key) || 0) + (end - cur) / 1000)
      cur = end + 1
    }
  }
  return m
}
function spansToHourMap(spans, start) {
  const arr = new Array(24).fill(0)
  const end = start + 86400000
  for (const [a, b] of spans) {
    const s = Math.max(a, start), e = Math.min(b, end - 1)
    if (e < s) continue
    let cur = s
    while (cur <= e) {
      const h = Math.floor((cur - start) / 3600000)
      const bound = start + (h + 1) * 3600000 - 1
      const to = Math.min(e, bound)
      if (h >= 0 && h < 24) arr[h] += (to - cur + 1) / 1000
      cur = to + 1
    }
  }
  return arr
}

// ---------- 通用用量提取（给"没写专用解析器"的工具用） ----------
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'prompt_tokens', 'completion_tokens', 'total_tokens', 'inputTokens', 'outputTokens']
function tokensFromUsage(u) {
  if (!u || typeof u !== 'object') return null
  const input = num(u.input_tokens ?? u.prompt_tokens ?? u.inputTokens ?? u.promptTokens)
  const output = num(u.output_tokens ?? u.completion_tokens ?? u.outputTokens ?? u.completionTokens)
  const cacheRead = num(u.cached_input_tokens ?? u.cache_read_input_tokens ?? u.cacheReadInputTokens
    ?? (u.cache && (u.cache.read ?? u.cache.cached)) ?? u.cached_tokens ?? u.cache_read)
  const cacheWrite = num(u.cache_creation_input_tokens ?? u.cache_write_input_tokens ?? u.cacheWriteInputTokens ?? (u.cache && u.cache.write))
  const reasoning = num(u.reasoning_output_tokens ?? u.reasoning_tokens ?? u.reasoningTokens)
  const total = num(u.total_tokens ?? u.totalTokens)
  if (!input && !output && !cacheRead && !total) return null
  return { input, output, cacheRead, cacheWrite, reasoning }
}
function findUsage(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return null
  if (USAGE_KEYS.some(k => k in obj)) {
    const t = tokensFromUsage(obj)
    if (t) return t
  }
  for (const key of ['usage', 'token_usage', 'tokenUsage', 'tokens', 'metrics', 'stats', 'info', 'message']) {
    if (obj[key]) { const t = findUsage(obj[key], depth + 1); if (t) return t }
  }
  return null
}
function findTime(obj, fallback, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return fallback
  for (const k of ['timestamp', 'ts', 'time', 'created_at', 'createdAt', 'created', 'date']) {
    const v = obj[k]
    if (typeof v === 'number' && v > 1e11) return v
    if (typeof v === 'number' && v > 1e9) return v * 1000
    if (typeof v === 'string') {
      const t = Date.parse(v)
      if (Number.isFinite(t)) return t
    }
  }
  return fallback
}
function findModel(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return null
  for (const k of ['model', 'modelId', 'model_id', 'modelName']) {
    const v = obj[k]
    if (typeof v === 'string' && v) return v
    if (v && typeof v === 'object' && typeof v.id === 'string') return v.id
  }
  return null
}

// ---------- 连接器统一形态 ----------
function emptyConn(id, label) {
  return { id, label, status: 'missing', note: '', days: new Map(), spans: [], times: [], sessions: 0, files: 0, error: null }
}
function dayAgg(days, key) {
  let d = days.get(key)
  if (!d) { d = { tokens: emptyTokens(), calls: 0, models: new Map(), peakTokens: 0, seenTokens: 0 }; days.set(key, d) }
  return d
}
function modelAgg(day, provider, model) {
  const k = `${provider || '?'}|${model || '?'}`
  let m = day.models.get(k)
  if (!m) { m = { provider: provider || '', model: model || '', tokens: emptyTokens(), calls: 0, recordedUsd: 0 }; day.models.set(k, m) }
  if (model) observedModels.add(String(model))
  return m
}

// ================= DSH =================
const DSH_SPANS_CACHE = path.join(ARGS.dir, 'dsh-spans.json')

// 账本里有逐小时 token 分布（planHourBuckets）：用它估每天有多少 token 落在官方 peak 时段
function computeDshPeakRatios(ledger, conn) {
  if (!ledger) return
  const buckets = ledger.planHourBuckets ? Object.values(ledger.planHourBuckets)[0] : null
  if (!buckets || typeof buckets !== 'object') return
  const peakCfg = book().peak || {}
  const pk = {
    windows: peakCfg.windows,
    weekdays: peakCfg.weekdays,
    holidays: (peakCfg.holidays && peakCfg.holidays.length) ? peakCfg.holidays : ledgerHolidays(),
  }
  let allTok = 0, allPeak = 0
  const byDate = new Map()
  for (const [ms, v] of Object.entries(buckets)) {
    const t = num(v && v.tokens) || num(v && v.total) || 0
    if (!t) continue
    const ts = Number(ms)
    if (!Number.isFinite(ts)) continue
    const isPeak = pricebook.isPeakTs(ts, pk)
    const k = dayKey(ts)
    const cur = byDate.get(k) || { t: 0, p: 0 }
    cur.t += t; if (isPeak) cur.p += t
    byDate.set(k, cur)
    allTok += t; if (isPeak) allPeak += t
  }
  if (!allTok) return
  for (const [k, v] of byDate) PEAK_FALLBACK.byDate.set(k, v)
  PEAK_FALLBACK.overall = allPeak / allTok
  for (const [k, day] of conn.days) {
    const rec = byDate.get(k)
    if (rec && rec.t > 0) { day.seenTokens = tokTotal(day.tokens); day.peakTokens = day.seenTokens * (rec.p / rec.t) }
  }
}

function readDsh() {
  const c = emptyConn('dsh', 'DeepSeek Harness')
  const ledgerFile = path.join(DSH_HOME, 'storages', 'cost-meter', 'ledger.json')
  const sessionsDir = path.join(DSH_HOME, 'sessions')
  if (!exists(ledgerFile) && !exists(sessionsDir)) return c
  c.status = 'connected'

  // 1) token / 费用历史
  const ledger = readJson(ledgerFile)
  if (ledger && ledger.days && typeof ledger.days === 'object') {
    for (const [key, d] of Object.entries(ledger.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue
      const day = dayAgg(c.days, key)
      addTokens(day.tokens, d)
      day.calls += num(d.calls)
      const recorded = num(d.costCny != null ? d.costCny : d.cost)
      const byModel = d.byProviderModel || {}
      for (const [mk, mv] of Object.entries(byModel)) {
        const i = mk.indexOf(':')
        const provider = i > 0 ? mk.slice(0, i) : ''
        const model = i > 0 ? mk.slice(i + 1) : mk
        const m = modelAgg(day, provider, model)
        addTokens(m.tokens, mv)
        m.calls += num(mv.calls)
        m.recordedUsd += num(mv.cost != null ? mv.cost : 0)
      }
      if (!Object.keys(byModel).length) modelAgg(day, 'dsh', 'unknown')
      if (recorded) day.recordedCny = (day.recordedCny || 0) + recorded
    }
  }

  // 1.5) 峰谷比例（账本逐小时分布 → 每天 peak token 占比）
  computeDshPeakRatios(ledger, c)

  // 2) 活跃区间（解压会话日志，按文件增量缓存）
  let cache = readJson(DSH_SPANS_CACHE) || { version: 1, files: {} }
  const next = { version: 1, files: {} }
  const files = []
  try {
    for (const dir of fs.readdirSync(sessionsDir)) {
      const sub = path.join(sessionsDir, dir)
      let st; try { st = fs.statSync(sub) } catch { continue }
      if (!st.isDirectory()) continue
      for (const inner of fs.readdirSync(sub)) {
        const dir2 = path.join(sub, inner)
        let st2; try { st2 = fs.statSync(dir2) } catch { continue }
        if (!st2.isDirectory()) continue
        const f = path.join(dir2, 'session.v4.jsonl.zstd')
        if (exists(f)) files.push(f)
      }
    }
  } catch (e) { c.error = String(e.message) }
  const allTimes = []
  for (const file of files) {
    let st; try { st = fs.statSync(file) } catch { continue }
    const prev = cache.files[file]
    let spans
    if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs && Array.isArray(prev.spans)) spans = prev.spans
    else {
      try {
        const text = decodeFrames(fs.readFileSync(file))
        const times = []
        for (const line of text.split('\n')) {
          if (!line.trim()) continue
          try { const ev = JSON.parse(line); if (Number.isFinite(ev.time)) times.push(ev.time) } catch {}
        }
        spans = mergeTimes(times)
      } catch { spans = [] }
    }
    next.files[file] = { size: st.size, mtimeMs: st.mtimeMs, spans }
    for (const s of spans) allTimes.push(s)
  }
  writeJsonAtomic(DSH_SPANS_CACHE, next)
  c.spans = allTimes
  c.files = files.length
  c.sessions = files.length
  c.note = ledger ? `账本 ${Object.keys(ledger.days || {}).length} 天 · 会话 ${files.length} 个` : `会话 ${files.length} 个（无账本）`
  return c
}

// ================= OpenCode =================
let OC_CACHE = null   // {size, mtimeMs, rowid, conn}：库没变就直接复用，变了只查新增行
function readOpencode() {
  const dbFile = path.join(HOME, '.local', 'share', 'opencode', 'opencode.db')
  if (!exists(dbFile)) return emptyConn('opencode', 'OpenCode')
  let st
  try { st = fs.statSync(dbFile) } catch { return emptyConn('opencode', 'OpenCode') }
  if (OC_CACHE && OC_CACHE.size === st.size && OC_CACHE.mtimeMs === st.mtimeMs) return OC_CACHE.conn

  const incremental = OC_CACHE && st.size >= OC_CACHE.size
  const c = incremental ? OC_CACHE.conn : emptyConn('opencode', 'OpenCode')
  c.status = 'connected'
  c.error = null
  let DatabaseSync
  try { ({ DatabaseSync } = require('node:sqlite')) } catch (e) { c.status = 'error'; c.note = 'node:sqlite 不可用'; return c }
  let db
  try {
    db = new DatabaseSync(dbFile, { readOnly: true })
    const fromRowid = incremental ? OC_CACHE.rowid : 0
    const stmt = fromRowid
      ? db.prepare("select rowid as rid, time_created, data from session_message where type='assistant' and rowid > ?")
      : db.prepare("select rowid as rid, time_created, data from session_message where type='assistant'")
    let maxRid = fromRowid
    // 用 iterate 而不是 all：这个库的数据列有 136MB，一次性读进数组会多占 300MB+
    const iterator = fromRowid ? stmt.iterate(fromRowid) : stmt.iterate()
    for (const row of iterator) {
      if (row.rid > maxRid) maxRid = row.rid
      let d
      try { d = JSON.parse(row.data) } catch { continue }
      const t = tokensFromUsage(d.tokens) || findUsage(d)
      if (!t) continue
      const ts = num(row.time_created) || findTime(d, 0)
      if (!ts) continue
      const provider = d.model && d.model.providerID ? String(d.model.providerID) : 'opencode'
      const model = d.model && d.model.id ? String(d.model.id) : 'unknown'
      const day = dayAgg(c.days, dayKey(ts))
      addTokens(day.tokens, t)
      peakCount(day, ts, t)
      day.calls += 1
      const m = modelAgg(day, provider, model)
      addTokens(m.tokens, t)
      m.calls += 1
      m.recordedUsd += num(d.cost)
      c.times = c.times || []
      c.times.push(ts)
      c.sessions++
    }
    c.spans = mergeTimes(c.times)
    c.note = `SQLite 里 ${c.sessions} 条助手消息`
    OC_CACHE = { size: st.size, mtimeMs: st.mtimeMs, rowid: maxRid, conn: c }
  } catch (e) {
    OC_CACHE = null
    return Object.assign(emptyConn('opencode', 'OpenCode'), { status: 'error', error: String(e.message), note: '读 opencode.db 失败' })
  } finally { try { db && db.close() } catch {} }
  return c
}

// ================= Codex CLI =================
const CODEX_CACHE = path.join(ARGS.dir, 'codex-cache.json')
function readCodex() {
  const c = emptyConn('codex', 'Codex CLI')
  const root = path.join(HOME, '.codex', 'sessions')
  if (!exists(root)) return c
  c.status = 'connected'
  const rawCache = readJson(CODEX_CACHE)
  const cache = rawCache && rawCache.version === 3 ? rawCache : { version: 3, files: {} }
  const next = { version: 3, files: {} }
  const files = []
  ;(function walk(dir, depth) {
    if (depth > 4) return
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (/^rollout-.*\.jsonl$/.test(e.name)) files.push(p)
    }
  })(root, 0)
  for (const file of files) {
    let st; try { st = fs.statSync(file) } catch { continue }
    const prev = cache.files[file]
    let entries
    if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs && Array.isArray(prev.entries)) entries = prev.entries
    else {
      entries = []
      let model = null
      try {
        for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
          if (!line.trim()) continue
          let ev; try { ev = JSON.parse(line) } catch { continue }
          const p = ev.payload || {}
          const et = p.type || ev.type || ''
          if (et === 'thread_settings_applied' && p.thread_settings && p.thread_settings.model) { model = String(p.thread_settings.model); continue }
          if (et === 'token_usage_record' && p.model) { model = String(p.model); continue }
          const mm = findModel(p) || findModel(ev)
          if (et === 'turn_context' && mm) model = mm
          if (et !== 'token_count') continue
          const info = p.info || {}
          const u = info.last_token_usage || info.total_token_usage
          const t = tokensFromUsage(u)
          if (!t) continue
          // OpenAI 口径：input_tokens 已包含 cached_input_tokens，减掉避免重复计价
          t.input = Math.max(0, num(t.input) - num(t.cacheRead))
          // output_tokens 已含 reasoning（last_usage_includes_reasoning），不重复加
          t.reasoning = 0
          const ts = findTime(ev, Date.now())
          entries.push({ ts, model: model || '未知模型', tokens: t })
        }
      } catch {}
    }
    next.files[file] = { size: st.size, mtimeMs: st.mtimeMs, entries }
    c.files++
    for (const e of entries) {
      const day = dayAgg(c.days, dayKey(e.ts))
      addTokens(day.tokens, e.tokens)
      peakCount(day, e.ts, e.tokens)
      day.calls += 1
      const m = modelAgg(day, 'openai', e.model)
      addTokens(m.tokens, e.tokens)
      m.calls += 1
      c.spans.push([e.ts, e.ts])
    }
  }
  writeJsonAtomic(CODEX_CACHE, next)
  c.spans = mergeTimes(c.spans.flatMap(s => [s[0]]))
  c.sessions = files.length
  c.note = `${files.length} 个 rollout 文件${c.status === 'connected' && !c.spans.length ? '（无用量记录）' : ''}`
  return c
}

// ================= Qoder（日志里只有 0，先记录状态） =================
function readQoder() {
  const c = emptyConn('qoder', 'Qoder')
  const root = path.join(HOME, '.qoder-cn', 'logs', 'sessions')
  if (!exists(path.join(HOME, '.qoder-cn')) && !exists(path.join(APPDATA, 'Qoder'))) return c
  if (!exists(root)) { c.status = 'no-usage'; c.note = '已安装，本地没有会话日志目录'; return c }
  c.status = 'no-usage'
  let files = 0, tokens = 0
  ;(function walk(dir, depth) {
    if (depth > 6) return
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.name.endsWith('.jsonl')) {
        files++
        try {
          for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
            if (!line.includes('input_tokens')) continue
            let ev; try { ev = JSON.parse(line) } catch { continue }
            const d = ev.data || {}
            const t = num(d.input_tokens) + num(d.output_tokens) + num(d.cache_read_input_tokens) + num(d.cache_creation_input_tokens)
            tokens += t
            if (t > 0) {
              const ts = findTime(ev, 0)
              const day = dayAgg(c.days, dayKey(ts || Date.now()))
              addTokens(day.tokens, {
                input: num(d.input_tokens), output: num(d.output_tokens),
                cacheRead: num(d.cache_read_input_tokens), cacheWrite: num(d.cache_creation_input_tokens), reasoning: 0,
              })
              day.calls += 1
              modelAgg(day, 'qoder', 'unknown').calls += 1
              c.spans.push([ts, ts])
            }
          }
        } catch {}
      }
    }
  })(root, 0)
  c.files = files
  c.note = files
    ? `会话日志 ${files} 个，token 字段全是 0（用量在云端，本地不记）`
    : '已安装，暂无可读日志'
  c.spans = mergeTimes(c.spans.flatMap(s => [s[0]]))
  return c
}

// ================= Claude Code =================
function readClaudeCode() {
  const c = emptyConn('claude-code', 'Claude Code')
  const root = path.join(HOME, '.claude', 'projects')
  if (!exists(root)) {
    if (exists(path.join(HOME, '.claude'))) { c.status = 'no-usage'; c.note = '装过 Claude Code，还没有本地会话文件' }
    return c
  }
  c.status = 'connected'
  const seen = new Set()
  ;(function walk(dir, depth) {
    if (depth > 4) return
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p, depth + 1); continue }
      if (!e.name.endsWith('.jsonl')) continue
      c.files++
      try {
        for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
          if (!line.includes('"usage"')) continue
          let ev; try { ev = JSON.parse(line) } catch { continue }
          const msg = ev.message || {}
          const t = tokensFromUsage(msg.usage)
          if (!t || !(t.input || t.output || t.cacheRead)) continue
          const id = msg.id || `${p}:${ev.timestamp}`
          if (seen.has(id)) continue
          seen.add(id)
          const ts = findTime(ev, 0) || Date.now()
          const day = dayAgg(c.days, dayKey(ts))
          addTokens(day.tokens, t); day.calls += 1
          peakCount(day, ts, t)
          const m = modelAgg(day, 'anthropic', msg.model || 'claude')
          addTokens(m.tokens, t); m.calls += 1
          c.spans.push([ts, ts])
        }
      } catch {}
    }
  })(root, 0)
  c.spans = mergeTimes(c.spans.flatMap(s => [s[0]]))
  c.note = `${c.files} 个 jsonl`
  return c
}

// ================= Antigravity（本地会话库，protobuf 字段） =================
function protoFields(buf) {
  const out = []
  if (!buf || !buf.length) return out
  let i = 0
  const varint = () => {
    let v = 0, sh = 0, b
    while (i < buf.length) {
      b = buf[i++]
      v += (b & 0x7f) * Math.pow(2, sh)
      if (!(b & 0x80)) break
      sh += 7
      if (sh > 56) break
    }
    return v
  }
  while (i < buf.length) {
    const key = varint()
    if (!key) break
    const f = Math.floor(key / 8), w = key & 7
    if (w === 0) out.push({ f, v: varint() })
    else if (w === 2) { const len = varint(); if (i + len > buf.length) break; out.push({ f, sub: buf.subarray(i, i + len) }); i += len }
    else if (w === 5) { if (i + 4 > buf.length) break; i += 4 }
    else if (w === 1) { if (i + 8 > buf.length) break; i += 8 }
    else break
  }
  return out
}
const AG_CACHE = new Map()
function parseAntigravityDb(DatabaseSync, file) {
  const res = { events: [], stepTimes: [], execSpans: [], error: null }
  let db = null
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (e) {
    try { db = new DatabaseSync(file) } catch (e2) { res.error = String((e2 && e2.message) || (e && e.message)); return res }
  }
  try {
    const execTimes = new Map()
    const execSteps = new Map()
    for (const r of db.prepare('SELECT idx, metadata FROM steps').all()) {
      const f = protoFields(r.metadata)
      const ex = f.find(x => x.f === 12), t = f.find(x => x.f === 1)
      if (!ex || !ex.sub || !t || !t.sub) continue
      const secF = protoFields(t.sub).find(x => x.f === 1)
      if (!secF || !secF.v) continue
      const ms = secF.v * 1000
      const id = Buffer.from(ex.sub).toString('utf8')
      if (!execTimes.has(id) || ms > execTimes.get(id)) execTimes.set(id, ms)
      let arr = execSteps.get(id)
      if (!arr) { arr = []; execSteps.set(id, arr) }
      arr.push(ms)
      res.stepTimes.push(ms)
    }
    // 每个执行是 agent 的一轮连续干活：从第一个步骤到最后一个步骤算活跃区间
    for (const [id, arr] of execSteps) {
      arr.sort((a, b) => a - b)
      let st = arr[0], prev = arr[0]
      const gap = GAP_MINUTES * 60 * 1000
      for (let i = 1; i < arr.length; i++) {
        if (arr[i] - prev > gap) { res.execSpans.push([st, prev]); st = arr[i] }
        prev = arr[i]
      }
      res.execSpans.push([st, prev])
    }
    for (const g of db.prepare('SELECT data FROM gen_metadata').all()) {
      const top = protoFields(g.data)
      const ex = top.find(x => x.f === 4), f1 = top.find(x => x.f === 1)
      if (!ex || !ex.sub || !f1 || !f1.sub) continue
      const id = Buffer.from(ex.sub).toString('utf8')
      const a1 = protoFields(f1.sub)
      const uf = a1.find(x => x.f === 4)
      if (!uf || !uf.sub) continue
      const u = protoFields(uf.sub)
      const nv = (k) => { const x = u.find(z => z.f === k); return x && x.v ? x.v : 0 }
      const input = nv(2), output = nv(3), cacheRead = nv(5)
      if (!input && !output && !cacheRead) continue
      const mf = a1.find(x => x.f === 19)
      const model = mf && mf.sub ? Buffer.from(mf.sub).toString('utf8') : 'gemini'
      const msgF = u.find(z => z.f === 11)
      const msgId = msgF && msgF.sub ? Buffer.from(msgF.sub).toString('utf8') : null
      res.events.push({ ts: execTimes.get(id) || 0, msgId, model, tokens: { input, output, cacheRead } })
    }
  } catch (e) { res.error = String(e.message) } finally { try { if (db) db.close() } catch {} }
  return res
}
function readAntigravity() {
  const c = emptyConn('antigravity', 'Antigravity')
  let DatabaseSync
  try { ({ DatabaseSync } = require('node:sqlite')) } catch (e) { c.status = 'error'; c.note = 'node:sqlite 不可用'; return c }
  const dirs = [path.join(HOME, '.gemini', 'antigravity', 'conversations'), path.join(HOME, '.gemini', 'antigravity-cli', 'conversations')]
  const files = []
  for (const dir of dirs) {
    if (!exists(dir)) continue
    try { for (const n of fs.readdirSync(dir)) if (n.endsWith('.db')) files.push(path.join(dir, n)) } catch {}
  }
  if (!files.length) return c
  c.status = 'connected'
  const seen = new Set()
  let calls = 0
  const stepTimes = []
  const realSpans = []
  for (const file of files) {
    let st; try { st = fs.statSync(file) } catch { continue }
    const hit = AG_CACHE.get(file)
    let parsed
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) parsed = hit.data
    else { parsed = parseAntigravityDb(DatabaseSync, file); AG_CACHE.set(file, { size: st.size, mtimeMs: st.mtimeMs, data: parsed }) }
    c.files++
    if (parsed.error) { c.error = c.error || parsed.error; continue }
    if (parsed.stepTimes && parsed.stepTimes.length) for (const t of parsed.stepTimes) stepTimes.push(t)
    if (parsed.execSpans && parsed.execSpans.length) for (const sp of parsed.execSpans) realSpans.push(sp)
    for (const ev of parsed.events) {
      if (ev.msgId) { if (seen.has(ev.msgId)) continue; seen.add(ev.msgId) }
      const ts = ev.ts
      if (!ts) continue
      const day = dayAgg(c.days, dayKey(ts))
      addTokens(day.tokens, ev.tokens); day.calls += 1; calls++
      peakCount(day, ts, ev.tokens)
      const m = modelAgg(day, 'google', ev.model)
      addTokens(m.tokens, ev.tokens); m.calls += 1
      c.times.push(ts)
    }
  }
  // 活跃区间：优先用 steps 的真实起止（同一执行轮次内连续算，间隔 >5 分钟才断开）
  c.spans = realSpans.length ? mergeSpans(realSpans) : mergeTimes(c.times)
  c.note = '本地会话 ' + c.files + ' 个，' + calls + ' 次模型调用'
  if (!calls) { c.status = 'no-usage'; c.note = '扫描 ' + c.files + ' 个本地会话，未找到 token 记录' }
  return c
}

// ================= Command Code =================
function readCommandCode() {
  const c = emptyConn('command-code', 'Command Code')
  const root = path.join(HOME, '.commandcode', 'projects')
  if (!exists(root)) return c
  c.status = 'connected'
  const seen = new Set()
  let calls = 0
  ;(function walk(dir, depth) {
    if (depth > 4) return
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { walk(p, depth + 1); continue }
      if (!e.name.endsWith('.jsonl') || e.name.endsWith('.checkpoints.jsonl')) continue
      c.files++
      try {
        for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
          if (!line.includes('"usage"')) continue
          let ev; try { ev = JSON.parse(line) } catch { continue }
          if (ev.type && ev.type !== 'message') continue
          const u = ev.usage
          if (!u || typeof u !== 'object') continue
          const id = ev.id || (ev.message && ev.message.meta && ev.message.meta.messageId) || (p + ':' + ev.timestamp)
          if (seen.has(id)) continue
          seen.add(id)
          const cacheRead = num(u.cacheReadTokens)
          const rawIn = num(u.inputTokens)
          const t = { input: Math.max(0, rawIn - cacheRead), output: num(u.outputTokens), cacheRead, cacheWrite: num(u.cacheWriteTokens), reasoning: 0 }
          if (!(t.input || t.output || t.cacheRead)) continue
          const ts = findTime(ev, 0)
          if (!ts) continue
          const model = String(ev.model || 'unknown')
          const provider = model.includes('/') ? model.split('/')[0] : 'commandcode'
          const day = dayAgg(c.days, dayKey(ts))
          addTokens(day.tokens, t); day.calls += 1; calls++
          peakCount(day, ts, t)
          const m = modelAgg(day, provider, model)
          addTokens(m.tokens, t); m.calls += 1
          m.recordedUsd += num(u.costUsd)
          c.spans.push([ts, ts])
        }
      } catch {}
    }
  })(root, 0)
  c.spans = mergeTimes(c.spans.flatMap(s => [s[0]]))
  c.note = c.files + ' 个 jsonl，' + calls + ' 条消息'
  if (!calls) { c.status = 'no-usage'; c.note = c.files + ' 个 jsonl，没找到用量记录' }
  return c
}

// ================= 通用嗅探（未来新工具） =================
function readGeneric(tool) {
  const c = emptyConn(tool.id, tool.label)
  const root = tool.paths && tool.paths[0]
  if (!root || !exists(root)) return c
  c.status = 'connected'
  const seen = new Set()
  let scanned = 0
  ;(function walk(dir, depth) {
    if (depth > 3 || scanned > 40) return
    let es; try { es = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (scanned > 40) return
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (/node_modules|Cache|GPUCache|Code Cache|logs|crash|blob/i.test(e.name)) continue
        walk(p, depth + 1)
        continue
      }
      if (!/\.(jsonl|json)$/i.test(e.name)) continue
      let st; try { st = fs.statSync(p) } catch { continue }
      if (st.size > 4 * 1024 * 1024 || st.size === 0) continue
      scanned++
      try {
        const text = fs.readFileSync(p, 'utf8')
        const lines = text.split('\n').slice(0, 4000)
        for (const line of lines) {
          if (!/tokens|usage/i.test(line)) continue
          let obj; try { obj = JSON.parse(line) } catch { continue }
          const t = findUsage(obj)
          if (!t || !(t.input || t.output || t.cacheRead)) continue
          const ts = findTime(obj, 0)
          if (!ts) continue
          const model = findModel(obj) || 'unknown'
          const h = `${ts}|${model}|${t.input}|${t.output}|${t.cacheRead}`
          if (seen.has(h)) continue
          seen.add(h)
          const day = dayAgg(c.days, dayKey(ts))
          addTokens(day.tokens, t); day.calls += 1
          peakCount(day, ts, t)
          const m = modelAgg(day, tool.id, model)
          addTokens(m.tokens, t); m.calls += 1
          c.spans.push([ts, ts])
        }
      } catch {}
    }
  })(root, 0)
  c.spans = mergeTimes(c.spans.flatMap(s => [s[0]]))
  c.files = scanned
  c.note = `自动识别：扫了 ${scanned} 个文件`
  if (!c.spans.length) { c.status = 'no-usage'; c.note = `自动识别：扫了 ${scanned} 个文件，没找到能认的 token 记录` }
  return c
}

// ================= 发现 =================
const DISCOVERY_FILE = path.join(ARGS.dir, 'discovery.json')
let discoveryCache = null
function getDiscovery(force) {
  const now = Date.now()
  if (!force && discoveryCache && discoveryCache.v === APP_VERSION && now - discoveryCache.scannedAt < DISCOVERY_TTL_MS) return discoveryCache
  const onDisk = readJson(DISCOVERY_FILE)
  if (!force && onDisk && onDisk.v === APP_VERSION && now - onDisk.scannedAt < DISCOVERY_TTL_MS) { discoveryCache = onDisk; return onDisk }
  try { discoveryCache = discover() } catch (e) { discoveryCache = { scannedAt: now, tools: [], unknown: [], error: String(e.message) } }
  discoveryCache.v = APP_VERSION
  try { writeJsonAtomic(DISCOVERY_FILE, discoveryCache) } catch {}
  return discoveryCache
}

const CONNECTORS = { dsh: readDsh, opencode: readOpencode, codex: readCodex, qoder: readQoder, 'claude-code': readClaudeCode, antigravity: readAntigravity, 'command-code': readCommandCode }
const NO_LOCAL_USAGE = new Set([
  'claude-desktop', 'gemini-app', 'trae', 'workbuddy', 'cursor', 'windsurf', 'cline', 'roo', 'kilo',
  'continue', 'aider', 'cherry', 'chatbox', 'lmstudio', 'ollama', 'jan', 'msty', 'anythingllm',
  'zed', 'warp', 'opencode-desktop', 'gemini-cli', 'qwen-code', 'iflow', 'copilot-cli', 'codebuddy',
])

function runConnectors(discovery) {
  const results = []
  for (const tool of discovery.tools) {
    const fn = CONNECTORS[tool.id]
    if (fn) {
      try { results.push(fn()) } catch (e) {
        const c = emptyConn(tool.id, tool.label); c.status = 'error'; c.note = String(e.message).slice(0, 200); results.push(c)
      }
      continue
    }
    if (tool.parser && NO_LOCAL_USAGE.has(tool.id)) {
      const c = emptyConn(tool.id, tool.label)
      c.status = 'no-usage'
      c.note = '已安装，但它把用量记在服务器，本地没有 token 明细'
      results.push(c)
    }
  }
  // 未知工具：通用嗅探
  for (const unknown of discovery.unknown) {
    try {
      const c = readGeneric({ id: 'auto-' + unknown.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label: unknown.name, paths: [unknown.path] })
      if (c.status === 'connected') results.push(c)
    } catch {}
  }
  return results
}

// ================= 合并 =================
function buildSnapshot() {
  const now = Date.now()
  const discovery = getDiscovery()
  const conns = runConnectors(discovery)

  const days = new Map()          // date -> {tokens, calls, byTool:Map, models:Map}
  const tools = new Map()         // id -> {id,label,tokens,calls,recordedCny,status,note}
  const spansByTool = new Map()   // id -> spans

  for (const c of conns) {
    tools.set(c.id, {
      id: c.id, label: c.label, status: c.status, note: c.note || '',
      tokens: emptyTokens(), calls: 0, recordedCny: 0, recordedUsd: 0,
      files: c.files || 0, sessions: c.sessions || 0, error: c.error || null,
    })
    if (c.status !== 'connected') continue

    let recordedCny = 0
    for (const [key, d] of c.days) {
      const day = days.get(key) || { tokens: emptyTokens(), calls: 0, byTool: new Map(), models: new Map() }
      days.set(key, day)
      addTokens(day.tokens, d.tokens)
      day.calls += d.calls
      let toolDay = day.byTool.get(c.id)
      if (!toolDay) { toolDay = { id: c.id, tokens: emptyTokens(), calls: 0, models: new Map() }; day.byTool.set(c.id, toolDay) }
      addTokens(toolDay.tokens, d.tokens)
      toolDay.calls += d.calls

      const tool = tools.get(c.id)
      addTokens(tool.tokens, d.tokens)
      tool.calls += d.calls

      for (const m of d.models.values()) {
        const mk = `${m.provider || ''}|${m.model || ''}`
        let dm = day.models.get(mk)
        if (!dm) { dm = { provider: m.provider, model: m.model, tokens: emptyTokens(), calls: 0, tools: new Set() }; day.models.set(mk, dm) }
        addTokens(dm.tokens, m.tokens); dm.calls += m.calls; dm.tools.add(c.id)
        // 每个工具自己按模型记一份，否则同一模型被两个工具共用时，工具费用会各算一遍
        let tm = toolDay.models.get(mk)
        if (!tm) { tm = { provider: m.provider, model: m.model, tokens: emptyTokens(), recordedUsd: 0 }; toolDay.models.set(mk, tm) }
        addTokens(tm.tokens, m.tokens)
        if (m.recordedUsd) tm.recordedUsd = (tm.recordedUsd || 0) + m.recordedUsd
      }
      if (d.recordedCny) { day.recordedCny = (day.recordedCny || 0) + d.recordedCny; tool.recordedCny += d.recordedCny; recordedCny += d.recordedCny }
      for (const m of d.models.values()) {
        const usd = num(m.recordedUsd)
        if (usd) { tool.recordedUsd += usd; tool.recordedCny += usd * book().fx.value }
      }
    }
    spansByTool.set(c.id, c.spans || [])
  }

  // 按天补零 + 费用 + 时长
  const allSpans = mergeSpans(conns.flatMap(c => (c.status === 'connected' ? c.spans || [] : [])))
  const activeByDay = spansToDayMap(allSpans)
  const perToolDay = new Map()
  for (const [id, spans] of spansByTool) perToolDay.set(id, spansToDayMap(mergeSpans(spans)))

  // 从装机那天算起（用户要求），而不是只算最近 14 天
  const installDay = installDayOf()
  const dataFirst = [...days.keys()].sort()[0]
  const firstKey = installDay || dataFirst || addDays(dayKey(now), -(DAYS_SHOWN - 1))
  const keys = []
  for (let k = firstKey; k <= dayKey(now); k = addDays(k, 1)) keys.push(k)
  for (const k of keys) if (!days.has(k)) days.set(k, { tokens: emptyTokens(), calls: 0, byTool: new Map(), models: new Map() })

  // DSH 桌面版没有单独的“打开”记录，用会话活跃区间当打开时间的下限（开着会话就一定开着软件）
  try {
    const dshByDay = {}
    for (const [k, sec] of activeByDay) if (sec > 0) dshByDay[k] = Math.round(sec)
    LEARNING.addRunHistory('dsh', 'DeepSeek Harness', dshByDay, {}, allSpans)
  } catch (err) { /* 补不了就算了，不影响主流程 */ }

  const wbPlan = usageCredits.planFor('workbuddy', ARGS.dir)
  const wbRate = wbPlan ? wbPlan.rate : 0
  const wbDayCredits = (WORKBUDDY && WORKBUDDY.byDayCredits) || {}
  const wbTotalCredits = (WORKBUDDY && WORKBUDDY.credits) || 0

  const learnSummary = LEARNING.summary(now, { from: firstKey })
  const learnByDay = new Map((learnSummary.days || []).map(x => [x.date, x]))

  const dayList = keys.map(k => {
    const d = days.get(k)
    const byTool = []
    const dayCredits = wbDayCredits[k] || 0
    const costPlan = dayCredits * wbRate
    const modelMeta = new Map()
    let costApi = 0
    for (const t of d.byTool.values()) {
      const { cny, perModel } = costOfToolDay(k, t)
      costApi += cny
      for (const [mk, q] of perModel) {
        const cur = modelMeta.get(mk) || { cost: 0, name: q.name, estimated: q.estimated, price: q.prices, peakRatio: q.peakRatio }
        cur.cost += q.cny
        cur.estimated = cur.estimated || q.estimated
        if (q.name && cur.name === '未匹配单价') cur.name = q.name
        modelMeta.set(mk, cur)
      }
      byTool.push({
        id: t.id, label: tools.get(t.id) ? tools.get(t.id).label : t.id,
        tokens: t.tokens, calls: t.calls, costApiCny: cny, costCny: cny,
        peakRatio: Math.round(ratioOfDay(t, k) * 1000) / 1000,
      })
    }
    if (dayCredits > 0) byTool.push({
      id: 'workbuddy', label: 'WorkBuddy', tokens: emptyTokens(), total: 0, calls: 0,
      costApiCny: 0, costPlanCny: costPlan, costCny: costPlan, credits: dayCredits, peakRatio: 0,
    })
    const models = [...d.models.values()].map(m => {
      const mk = `${m.provider || ''}|${m.model || ''}`
      const meta = modelMeta.get(mk) || { cost: 0, name: '未匹配单价', estimated: true }
      return {
        provider: m.provider, model: m.model, tools: [...m.tools],
        tokens: m.tokens, total: tokTotal(m.tokens), calls: m.calls,
        costApiCny: meta.cost, priceName: meta.name, priceEstimated: meta.estimated,
        price: meta.price || null, peakRatio: meta.peakRatio || 0,
      }
    }).sort((a, b) => b.total - a.total)
    const hoursByTool = {}
    for (const [id] of perToolDay) hoursByTool[id] = spansToHourMap(mergeSpans(spansByTool.get(id) || []), dayStart(k))
    return {
      date: k,
      tokens: d.tokens,
      total: tokTotal(d.tokens),
      calls: d.calls,
      costApiCny: costApi,
      costPlanCny: costPlan,
      costCny: costApi + costPlan,
      credits: dayCredits,
      costRecordedCny: d.recordedCny || 0,
      recordedKnown: !!(d.recordedCny),
      activeSeconds: activeByDay.get(k) || 0,
      byTool,
      models,
      hours: { all: spansToHourMap(allSpans, dayStart(k)), ...hoursByTool },
      run: (() => {
        const run = Object.assign({}, (learnByDay.get(k) && learnByDay.get(k).run) || {})
        // DSH 桌面版自己有会话日志：开着会话就一定开着软件，历史只能这样反推（下限）
        const active = Math.round(activeByDay.get(k) || 0)
        if (active > 0) {
          const prev = run.dsh && run.dsh.seconds ? run.dsh.seconds : 0
          if (active > prev) run.dsh = { id: 'dsh', label: 'DeepSeek Harness', seconds: active, count: 0, approx: true }
        }
        return run
      })(),
      chat: (learnByDay.get(k) && learnByDay.get(k).chat) || {},
      learnSeconds: Math.round((learnByDay.get(k) && learnByDay.get(k).seconds) || 0),
      isToday: k === dayKey(now),
    }
  })

  const today = dayList[dayList.length - 1]

  // 全部历史（包含 14 天窗口之外的），用于"累计"
  const fullDays = []
  const toolCostAll = new Map()
  for (const [k, d] of days) {
    const dayCredits = wbDayCredits[k] || 0
    const costPlan = dayCredits * wbRate
    let costApi = 0
    for (const td of d.byTool.values()) {
      const { cny } = costOfToolDay(k, td)
      costApi += cny
      toolCostAll.set(td.id, (toolCostAll.get(td.id) || 0) + cny)
    }
    fullDays.push({
      date: k, total: tokTotal(d.tokens), costApiCny: costApi, costPlanCny: costPlan, costCny: costApi + costPlan,
      credits: dayCredits, costRecordedCny: d.recordedCny || 0,
      calls: d.calls, activeSeconds: activeByDay.get(k) || 0,
    })
  }
  const totals = fullDays.reduce((acc, d) => {
    acc.tokens += d.total; acc.costApiCny += d.costApiCny; acc.costPlanCny += d.costPlanCny || 0; acc.costCny += d.costCny || 0
    acc.credits += d.credits || 0; acc.costRecordedCny += d.costRecordedCny
    acc.calls += d.calls; acc.activeSeconds += d.activeSeconds; return acc
  }, { tokens: 0, costApiCny: 0, costPlanCny: 0, costCny: 0, credits: 0, costRecordedCny: 0, calls: 0, activeSeconds: 0 })
  const weekStart = addDays(dayKey(now), -6)
  const week = fullDays.filter(d => d.date >= weekStart).reduce((acc, d) => {
    acc.tokens += d.total; acc.costApiCny += d.costApiCny; acc.costCny += d.costCny || 0; acc.calls += d.calls; acc.activeSeconds += d.activeSeconds; return acc
  }, { tokens: 0, costApiCny: 0, costCny: 0, calls: 0, activeSeconds: 0 })

  // 工具总计（全部历史，不只 14 天）
  const toolTotals = {}
  for (const [id, t] of tools) {
    let activeSeconds = 0
    for (const [k, v] of (perToolDay.get(id) || new Map())) activeSeconds += v
    toolTotals[id] = {
      id, label: t.label, status: t.status, note: t.note,
      tokens: t.tokens, total: tokTotal(t.tokens), calls: t.calls,
      costApiCny: toolCostAll.get(id) || 0,
      costCny: toolCostAll.get(id) || 0,
      recordedCny: t.recordedCny,
      activeSeconds,
      files: t.files, sessions: t.sessions, error: t.error,
    }
  }

  if (wbTotalCredits > 0) {
    const base = toolTotals.workbuddy || { id: 'workbuddy', label: 'WorkBuddy', status: 'no-usage', tokens: emptyTokens(), total: 0, calls: 0, activeSeconds: 0, files: 0, error: null }
    toolTotals.workbuddy = Object.assign(base, {
      note: '对话在云端，本地只有会话时间和积分',
      costPlanCny: wbTotalCredits * wbRate, costCny: (Number(base.costApiCny) || 0) + wbTotalCredits * wbRate,
      credits: wbTotalCredits, plan: wbPlan ? wbPlan.plan : '',
      sessions: WORKBUDDY ? WORKBUDDY.sessions : 0,
    })
  }

  // 手动补录（手机端 / 云端账号 / 其它设备），不写进 days，只并入累计
  const manual = manualUsage.read(ARGS.dir)
  const manualItems = []
  for (const m of manual.items) {
    const rate = m.cnyPerCredit || (wbPlan && m.id === 'workbuddy' ? wbRate : (usageCredits.planFor(m.id, ARGS.dir) || {}).rate) || 0
    const cny = m.credits * rate
    if (m.id === 'workbuddy') {
      const base = toolTotals.workbuddy || { id: 'workbuddy', label: 'WorkBuddy', status: 'no-usage', note: '', tokens: emptyTokens(), total: 0, calls: 0, activeSeconds: 0, files: 0, error: null }
      base.credits = (Number(base.credits) || 0) + m.credits
      base.manualCredits = (Number(base.manualCredits) || 0) + m.credits
      base.costPlanCny = (Number(base.costPlanCny) || 0) + cny
      base.costCny = (Number(base.costCny) || 0) + cny
      base.activeSeconds = (Number(base.activeSeconds) || 0) + m.seconds
      base.manualNote = m.note
      toolTotals.workbuddy = base
    } else {
      const base = toolTotals[m.id] || { id: m.id, label: m.id, status: 'no-usage', note: '', tokens: emptyTokens(), total: 0, calls: 0, activeSeconds: 0, files: 0, error: null }
      base.credits = (Number(base.credits) || 0) + m.credits
      base.manualCredits = (Number(base.manualCredits) || 0) + m.credits
      base.costPlanCny = (Number(base.costPlanCny) || 0) + cny
      base.costCny = (Number(base.costCny != null ? base.costCny : base.costApiCny) || 0) + cny
      base.activeSeconds = (Number(base.activeSeconds) || 0) + m.seconds
      base.manualNote = m.note
      toolTotals[m.id] = base
    }
    totals.credits += m.credits
    totals.costPlanCny += cny
    totals.costCny += cny
    totals.activeSeconds += m.seconds
    manualItems.push({ id: m.id, credits: m.credits, seconds: m.seconds, cny, rate, note: m.note, plan: m.plan })
    log('手动补录', m.id, '积分', m.credits, '秒', m.seconds, '≈¥', cny.toFixed(2))
  }

  const sources = {}
  for (const c of conns) {
    sources[c.id] = {
      id: c.id, label: c.label, status: c.status, note: c.note || '',
      tokensToday: today && today.byTool.find(x => x.id === c.id) ? today.byTool.find(x => x.id === c.id).tokens : emptyTokens(),
      files: c.files || 0, sessions: c.sessions || 0, error: c.error || null,
      available: c.status === 'connected',
    }
  }

  // 新发现：把"这次扫到但上次没有"的工具标出来
  const knownIds = new Set(discovery.tools.map(t => t.id))
  const discovered = discovery.tools.map(t => {
    const s = sources[t.id]
    return {
      id: t.id, label: t.label,
      status: s ? s.status : 'no-usage',
      note: s ? s.note : '已安装，未找到可读用量',
      path: t.paths[0],
      credits: t.id === 'workbuddy' ? wbTotalCredits : 0,
      costPlanCny: t.id === 'workbuddy' ? wbTotalCredits * wbRate : 0,
      plan: t.id === 'workbuddy' && wbPlan ? wbPlan.plan : '',
    }
  })
  for (const u of discovery.unknown) {
    discovered.push({ id: 'auto-' + u.name, label: u.name, status: 'unknown', note: '发现了这个 AI 工具，但还看不懂它的用量格式', path: u.path })
  }

  const lastAt = allSpans.length ? allSpans[allSpans.length - 1][1] : 0
  return {
    ok: true,
    generatedAt: now,
    today: dayKey(now),
    ledger: {
      available: sources.dsh ? sources.dsh.available : false,
      from: (() => { const ks = [...days.keys()].sort(); return ks.length ? ks[0] : null })(),
      daysKnown: days.size,
    },
    week, totals, days: dayList,
    toolTotals,
    manual: { file: manual.file, items: manualItems, error: manual.error || null },
    sources,
    activity: { lastAt, fresh: Date.now() - lastAt < 10 * 60 * 1000 },
    discovery: {
      scannedAt: discovery.scannedAt,
      count: discovered.length,
      connected: discovered.filter(d => d.status === 'connected').length,
      items: discovered,
      unknown: discovery.unknown.map(u => ({ name: u.name, path: u.path })),
    },
    learning: learnSummary,
    meta: {
      source: '多源自动发现 + 按 token 计价',
      cnyPerUsd: book().fx.value,
      pricingNote: '按各家公开 API 标价（token × 单价 × 当时汇率）估算，不是账单金额；单价随官方调整，改价只影响生效之后的用量',
      pricing: (() => {
        const sum = pricebook.summary(book())
        const day = pricebook.todayKeyLocal()
        const list = []
        for (const key of Object.keys(book().models || {})) {
          const entry = pricebook.entryAt(book(), key, day)
          if (!entry) continue
          const m = book().models[key]
          list.push({
            key,
            label: m.label || key.split('/').pop(),
            source: m.source || '',
            from: entry.from || '',
            base: entry.base || null,
            peak: entry.peak || null,
            windows: entry.windows || sum.windows,
          })
        }
        list.sort((a, b) => a.key.localeCompare(b.key))
        return Object.assign({}, sum, { list })
      })(),
      plans: usageCredits.summary(ARGS.dir),
      gapMinutes: GAP_MINUTES,
      daysShown: DAYS_SHOWN,
      installDay: firstKey,
      dshHome: DSH_HOME,
    },
  }
}

// ================= 主循环 =================
function writeSnapshot() {
  const snap = buildSnapshot()
  writeJsonAtomic(ARGS.out, snap)
  return snap
}

async function main() {
  // 先跑一遍再核对价目：第一遍会把“本机见过的模型名”收集起来，核对时才知道要查哪些模型
  if (ARGS.once) {
    writeSnapshot()
    await refreshPrices(true)
    const snap = writeSnapshot()
    log('snapshot written', ARGS.out, 'tools=', Object.keys(snap.toolTotals).length,
      'today=', (snap.days[snap.days.length - 1].total / 1e6).toFixed(1) + 'M',
      'price=', (snap.meta.pricing && snap.meta.pricing.checkedAt) ? 'checked' : 'cached')
    process.exit(0)
  }
  let running = false
  const tick = () => {
    if (running) return
    running = true
    // 每次快照前顺手采样一次前台窗口（内部有 60 秒节流，不会每次真跑 PowerShell）
    LEARNING.maybeSample().catch(() => {}).finally(() => {
      try { writeSnapshot() } catch (e) { log('snapshot error', e.message) }
      running = false
    })
  }
  tick()
  try { await refreshPrices(true) } catch (e) { log('价目核对异常', e.message) }
  tick()
  setInterval(tick, Math.max(2000, ARGS.interval))
  // 每 5 分钟看一次是否到了核对时间（45 分钟一次），后台跑不阻塞
  setInterval(() => { if (pricebook.due(book())) refreshPrices(false) }, 5 * 60 * 1000)
  log('aggregator started', 'out=', ARGS.out, 'interval=', ARGS.interval)
}
main()
