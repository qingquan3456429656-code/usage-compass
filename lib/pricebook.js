'use strict'
// 价目簿：官方定价 + 生效日期 + 峰谷价，历史只按“当时生效的那一档”计价。
// 说明：金额一律用美元/百万 token；人民币按汇率换算；新增价格变化只影响从“开始生效那天”起的 token。
const fs = require('fs')
const path = require('path')

const DEEPSEEK_DOCS = 'https://api-docs.deepseek.com/quick_start/pricing'
const OPENROUTER_MODELS = 'https://openrouter.ai/api/v1/models'
const FX_URL = 'https://open.er-api.com/v6/latest/USD'
const REFRESH_MS = 45 * 60 * 1000
const SEED_FROM = '2026-10-01'
const FX_FALLBACK = 7.2

// 官方文档：off-peak 是 peak 的一半；peak = UTC 周一至周五 01:00-04:00、06:00-10:00，中国法定节假日全天 off-peak
const DEFAULT_WINDOWS = [[1, 4], [6, 10]]
const DEFAULT_WEEKDAYS = [1, 2, 3, 4, 5]

// 模型别名：本机工具里看到的模型名 → 价目簿里的键
const ALIASES = {
  'deepseek-v4.1-flash': 'deepseek/deepseek-flash',
  'deepseek-v4-flash': 'deepseek/deepseek-flash',
  'deepseek-chat': 'deepseek/deepseek-flash',
  'deepseek-flash': 'deepseek/deepseek-flash',
  'deepseek-v4-pro': 'deepseek/deepseek-v4-pro',
  'deepseek-reasoner': 'deepseek/deepseek-v4-pro',
  'gpt-5-codex': 'openai/gpt-5-codex',
}

// OpenRouter 上改名 / 只保留新版时，用这些 id 兜底（找不到原 id 也能拿到官方价）
const OPENROUTER_FALLBACK_IDS = {
  'openai/gpt-5-codex': ['openai/gpt-5.1-codex', 'openai/gpt-5-codex-2025-09-15'],
}

// 内置基线（没网时用，字段含义同官方 declared 价，美元/百万 token）
const BASELINE = {
  'deepseek/deepseek-flash': {
    label: 'deepseek-flash', source: '内置基线',
    base: { input: 0.15, cacheRead: 0.003, cacheWrite: 0.15, output: 0.6 },
    peak: { input: 0.3, cacheRead: 0.006, cacheWrite: 0.3, output: 1.2 },
    windows: DEFAULT_WINDOWS,
  },
  'deepseek/deepseek-v4-pro': {
    label: 'deepseek-v4-pro', source: '内置基线',
    base: { input: 0.66, cacheRead: 0.022, cacheWrite: 0.66, output: 1.98 },
    peak: { input: 1.32, cacheRead: 0.044, cacheWrite: 1.32, output: 3.96 },
    windows: DEFAULT_WINDOWS,
  },
  'openai/gpt-5-codex': {
    label: 'gpt-5-codex', source: '内置基线',
    base: { input: 1.25, cacheRead: 0.125, cacheWrite: 1.25, output: 10 },
    peak: null,
  },
  'anthropic/claude-sonnet-4.5': {
    label: 'claude-sonnet-4.5', source: '内置基线',
    base: { input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
    peak: null,
  },
  'google/gemini-2.5-pro': {
    label: 'gemini-2.5-pro', source: '内置基线',
    base: { input: 1.25, cacheRead: 0.31, cacheWrite: 1.25, output: 10 },
    peak: null,
  },
}

function fileOf(dir) { return path.join(dir, 'prices.json') }

function todayKeyLocal(d = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function load(dir) {
  try { return JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')) } catch { return null }
}
function save(dir, book) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = fileOf(dir) + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(book, null, 1))
    fs.renameSync(tmp, fileOf(dir))
  } catch (e) { /* 忽略：拿不到就继续用内存里的 */ }
}

// 生成初始价目簿：内置基线 + 从 xx 起的生效日期（之后官方一变价就追加一条）
function seed(holidays) {
  const models = {}
  for (const [key, v] of Object.entries(BASELINE)) {
    models[key] = {
      label: v.label,
      source: v.source,
      history: [{
        from: SEED_FROM, at: Date.now(),
        base: { ...v.base }, peak: v.peak ? { ...v.peak } : null,
        source: v.source,
      }],
    }
  }
  return {
    version: 2,
    updatedAt: Date.now(),
    lastCheck: { at: 0, ok: false, error: '尚未联网核对' },
    fx: { value: FX_FALLBACK, at: 0, source: '内置 7.2' },
    peak: { windows: DEFAULT_WINDOWS, weekdays: DEFAULT_WEEKDAYS, holidays: holidays || [] },
    models,
    changes: [],
  }
}

// ---------- 峰谷判断（官方口径：UTC 工作日 01-04、06-10；中国法定节假日全天非高峰） ----------
function utcHour(ts) { return new Date(ts).getUTCHours() }
function utcDay(ts) { return new Date(ts).getUTCDay() } // 0=周日
function beijingDate(ts) { return new Date(ts + 8 * 3600e3) }

function isPeakTs(ts, peak) {
  const p = peak || { windows: DEFAULT_WINDOWS, weekdays: DEFAULT_WEEKDAYS, holidays: [] }
  const d = new Date(ts)
  const wd = d.getUTCDay()
  if (!(p.weekdays || DEFAULT_WEEKDAYS).includes(wd)) return false
  const h = d.getUTCHours()
  const inWin = (p.windows || DEFAULT_WINDOWS).some(([a, b]) => (b > a ? h >= a && h < b : h >= a || h < b))
  if (!inWin) return false
  const bj = beijingDate(ts).toISOString().slice(0, 10)
  if ((p.holidays || []).includes(bj)) return false
  return true
}

// ---------- 解析官方页面 ----------
function textOf(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
}

// 官方价目表结构：列 = deepseek-flash、deepseek-v4-pro；每行 OFF-PEAK 两列 + PEAK 两列
function parseDeepseek(html) {
  const text = textOf(html)
  const numsAfter = (anchor, count) => {
    const i = text.indexOf(anchor)
    if (i < 0) return null
    const seg = text.slice(i, i + 260)
    const nums = [...seg.matchAll(/\$\s*([0-9]+(?:\.[0-9]+)?)/g)].map(m => Number(m[1]))
    // 第一个数字通常是 OFF-PEAK 的 flash，随后是 pro，再是 PEAK 的 flash、pro
    return nums.length >= count ? nums.slice(0, count) : null
  }
  const hit = numsAfter('CACHE HIT', 4)
  const miss = numsAfter('CACHE MISS', 4)
  const out = numsAfter('1M OUTPUT TOKENS', 4)
  if (!hit || !miss || !out) return null
  const mk = (offFlash, offPro, peakFlash, peakPro) => ([
    { id: 'deepseek/deepseek-flash', base: offFlash, peak: peakFlash },
    { id: 'deepseek/deepseek-v4-pro', base: offPro, peak: peakPro },
  ])
  const rows = { cacheRead: mk(hit[0], hit[1], hit[2], hit[3]), input: mk(miss[0], miss[1], miss[2], miss[3]), output: mk(out[0], out[1], out[2], out[3]) }
  const models = {}
  for (const id of ['deepseek/deepseek-flash', 'deepseek/deepseek-v4-pro']) {
    const base = {}, peak = {}
    for (const [field, list] of Object.entries(rows)) {
      const cell = list.find(x => x.id === id)
      if (!cell) return null
      base[field] = cell.base
      peak[field] = cell.peak
    }
    base.cacheWrite = base.input
    peak.cacheWrite = peak.input
    models[id] = { base, peak }
  }
  // 抓峰谷时段（可选，抓不到用默认）
  let windows = DEFAULT_WINDOWS
  const m = text.match(/Peak hours are ([^.]*?) UTC/i)
  if (m) {
    const ranges = [...m[1].matchAll(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/g)]
    if (ranges.length) windows = ranges.map(x => [Number(x[1]), Number(x[3])])
  }
  return { models, windows }
}

// ---------- 解析 OpenRouter ----------
function perMTok(v) { const n = Number(v); return Number.isFinite(n) ? n * 1e6 : 0 }

function parseOpenRouter(json) {
  const out = {}
  for (const m of json.data || []) {
    const p = m.pricing || {}
    if (!p.prompt && !p.completion) continue
    const base = {
      input: perMTok(p.prompt),
      output: perMTok(p.completion),
      cacheRead: perMTok(p.input_cache_read || 0) || perMTok(p.prompt),
      cacheWrite: perMTok(p.input_cache_write || 0) || perMTok(p.prompt),
    }
    let peak = null
    if (Array.isArray(p.overrides) && p.overrides.length) {
      // 有些条目把峰谷写成 overrides：取最贵的一档当 peak
      let best = null
      for (const o of p.overrides) {
        const cand = { input: perMTok(o.prompt), output: perMTok(o.completion), cacheRead: perMTok(o.input_cache_read || o.prompt), cacheWrite: perMTok(o.input_cache_write || o.prompt) }
        if (!best || cand.input > best.input) best = cand
      }
      if (best && best.input > base.input * 1.2) peak = best
    }
    out[m.id] = { base, peak, name: m.name || m.id }
  }
  return out
}

// ---------- 匹配模型 ----------
function normalize(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '') }

function resolveKey(book, model) {
  const raw = String(model || '').trim()
  if (!raw) return null
  const lower = raw.toLowerCase().replace(/\|/g, '/')
  if (book.models[lower]) return lower
  if (ALIASES[lower] && book.models[ALIASES[lower]]) return ALIASES[lower]
  // 去掉 provider 前缀再找（opencode-go|deepseek-v4.1-flash 这种）
  const tail = lower.includes('/') ? lower.split('/').pop() : lower
  if (ALIASES[tail] && book.models[ALIASES[tail]]) return ALIASES[tail]
  for (const key of Object.keys(book.models)) {
    const kTail = key.split('/').pop()
    if (kTail === tail) return key
    if (book.models[key].label && book.models[key].label.toLowerCase() === tail) return key
  }
  // 模糊：去掉分隔符后相等 or 前缀相同（gpt-5-codex ≈ gpt-5.1-codex）
  const nt = normalize(tail)
  for (const key of Object.keys(book.models)) {
    const nk = normalize(key)
    const nkTail = normalize(key.split('/').pop())
    if (nkTail === nt) return key
    if (nt && nkTail.startsWith(nt.split('codex')[0]) && nt.split('codex')[0].length > 4 && nkTail.includes('codex')) return key
  }
  return null
}

// 某天生效的价格（history 里 from <= day 的最后一条）
function entryAt(book, key, dayKey) {
  const m = book.models[key]
  if (!m || !Array.isArray(m.history) || !m.history.length) return null
  let best = m.history[0]
  for (const h of m.history) if (h.from <= dayKey) best = h
  return best
}

function pick(entry, field, peakRatio, usePeak) {
  if (!entry) return 0
  const base = entry.base[field] || 0
  const peak = entry.peak ? (entry.peak[field] != null ? entry.peak[field] : base) : base
  if (!usePeak || !entry.peak) return base
  const r = Math.max(0, Math.min(1, peakRatio || 0))
  return base * (1 - r) + peak * r
}

// 一次报价：返回美元/人民币、用到的价格、是否估算（没匹配到官方价）
function quote(book, model, tokens, dayKey, peakRatio) {
  const key = resolveKey(book, model)
  const entry = key ? entryAt(book, key, dayKey) : null
  if (!entry) {
    // 没匹配到：按内置兜底 1/0.1/3 美元每百万
    const t = tokens || {}
    const usd = ((t.input || 0) / 1e6) * 1 + ((t.cacheRead || 0) / 1e6) * 0.1 + ((t.cacheWrite || 0) / 1e6) * 1 + (((t.output || 0) + (t.reasoning || 0)) / 1e6) * 3
    return { usd, cny: usd * (book.fx ? book.fx.value : FX_FALLBACK), name: '未匹配单价', key: null, estimated: true, peakRatio: 0 }
  }
  const usePeak = !!(entry.peak)
  const r = usePeak ? Math.max(0, Math.min(1, peakRatio || 0)) : 0
  const t = tokens || {}
  const usd =
    ((t.input || 0) / 1e6) * pick(entry, 'input', r, usePeak) +
    ((t.cacheRead || 0) / 1e6) * pick(entry, 'cacheRead', r, usePeak) +
    ((t.cacheWrite || 0) / 1e6) * pick(entry, 'cacheWrite', r, usePeak) +
    (((t.output || 0) + (t.reasoning || 0)) / 1e6) * pick(entry, 'output', r, usePeak)
  return {
    usd,
    cny: usd * (book.fx ? book.fx.value : FX_FALLBACK),
    name: book.models[key].label || key,
    key,
    estimated: !book.models[key].history.length,
    peakRatio: r,
    prices: {
      input: pick(entry, 'input', r, usePeak),
      cacheRead: pick(entry, 'cacheRead', r, usePeak),
      output: pick(entry, 'output', r, usePeak),
    },
  }
}

// 记录一次价目（同一天同价不重复追加；变了就追加一条“从今天起”）
function applyPrice(book, key, price, source, dayKey) {
  if (!price || !price.base) return false
  const same = (a, b) => {
    if (!a || !b) return a === b
    const f = ['input', 'cacheRead', 'cacheWrite', 'output']
    return f.every(k => Math.abs((a[k] || 0) - (b[k] || 0)) < 1e-6)
  }
  if (!book.models[key]) {
    book.models[key] = { label: key.split('/').pop(), source, history: [] }
  }
  const hist = book.models[key].history
  const last = hist[hist.length - 1]
  if (last && same(last.base, price.base) && same(last.peak, price.peak)) {
    last.at = Date.now()
    last.source = source
    book.models[key].source = source
    return false
  }
  if (last && last.from === dayKey) {
    // 今天已经记过一条，直接改它（同一天多次核对不堆历史）
    const before = { ...last.base }
    last.base = { ...price.base }
    last.peak = price.peak ? { ...price.peak } : null
    last.at = Date.now()
    last.source = source
    book.models[key].source = source
    if (!same(before, price.base)) {
      book.changes.push({ key, from: dayKey, at: Date.now(), before, after: { ...price.base }, source })
      book.changes = book.changes.slice(-20)
    }
    return true
  }
  hist.push({ from: dayKey, at: Date.now(), base: { ...price.base }, peak: price.peak ? { ...price.peak } : null, source })
  book.models[key].source = source
  if (hist.length > 40) hist.splice(0, hist.length - 40)
  book.changes.push({ key, from: dayKey, at: Date.now(), before: last ? { ...last.base } : null, after: { ...price.base }, source })
  book.changes = book.changes.slice(-20)
  return true
}

async function fetchText(url, ms = 15000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'user-agent': 'usage-compass/1.1 (+local widget)' } })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return await res.text()
  } finally { clearTimeout(timer) }
}

// 联网核对一次：官方文档（DeepSeek）+ OpenRouter（其它家）+ 汇率
function pickOpenRouterCandidate(prices, want) {
  const id = String(want).toLowerCase().replace(/\|/g, '/')
  if (prices[id]) return prices[id]
  for (const alt of OPENROUTER_FALLBACK_IDS[id] || []) {
    if (prices[alt]) return prices[alt]
  }
  const tail = id.split('/').pop()
  const hit = Object.keys(prices).find(k => k.split('/').pop() === tail)
  return hit ? prices[hit] : null
}

async function refresh(dir, opts = {}) {
  const book = load(dir) || seed(opts.holidays)
  const dayKey = todayKeyLocal()
  const notes = []
  const errors = []
  let changed = 0

  // 1) DeepSeek 官方
  try {
    const html = await fetchText(DEEPSEEK_DOCS)
    const parsed = parseDeepseek(html)
    if (!parsed) throw new Error('官方价目表解析失败（页面结构可能变了）')
    if (parsed.windows) book.peak.windows = parsed.windows
    for (const [key, price] of Object.entries(parsed.models)) {
      if (applyPrice(book, key, price, 'DeepSeek 官方', dayKey)) changed++
      else book.models[key].source = 'DeepSeek 官方'
    }
    notes.push('DeepSeek 官方价目已核对')
  } catch (e) { errors.push('DeepSeek: ' + String(e.message).slice(0, 120)) }

  // 2) OpenRouter：给非 DeepSeek 模型补价（也兜底 DeepSeek）
  try {
    const json = JSON.parse(await fetchText(OPENROUTER_MODELS, 25000))
    const prices = parseOpenRouter(json)
    const wanted = new Set(opts.models || [])
    for (const want of wanted) {
      let key = resolveKey(book, want)
      const cand = pickOpenRouterCandidate(prices, want)
      if (!key && cand) key = String(want).toLowerCase().replace(/\|/g, '/')
      // 认不出来的模型不凭空造价目，交给通用兜底价并标「估算」
      if (!key) continue
      if (book.models[key] && book.models[key].source === 'DeepSeek 官方') continue
      if (!cand) continue
      if (applyPrice(book, key, cand, 'OpenRouter（各家公开价）', dayKey)) changed++
      else book.models[key].source = 'OpenRouter（各家公开价）'
    }
    notes.push('OpenRouter 价目已核对')
  } catch (e) { errors.push('OpenRouter: ' + String(e.message).slice(0, 120)) }

  // 3) 汇率
  try {
    const fx = JSON.parse(await fetchText(FX_URL, 12000))
    const cny = fx && fx.rates && fx.rates.CNY
    if (Number.isFinite(cny) && cny > 0) {
      book.fx = { value: Math.round(cny * 1000) / 1000, at: Date.now(), source: 'open.er-api.com' }
      notes.push('汇率已更新')
    }
  } catch (e) { errors.push('汇率: ' + String(e.message).slice(0, 120)) }

  book.updatedAt = Date.now()
  book.lastCheck = { at: Date.now(), ok: errors.length < 3, error: errors.join(' · ') || null, notes }
  save(dir, book)
  return { ok: errors.length < 3, book, changed, notes, errors }
}

function due(book) { return !book || !book.lastCheck || !book.lastCheck.at || Date.now() - book.lastCheck.at > REFRESH_MS }

function summary(book) {
  return {
    checkedAt: book.lastCheck ? book.lastCheck.at : 0,
    ok: book.lastCheck ? book.lastCheck.ok : false,
    error: book.lastCheck ? book.lastCheck.error : null,
    fx: book.fx ? book.fx.value : FX_FALLBACK,
    fxSource: book.fx ? book.fx.source : '',
    models: Object.keys(book.models).length,
    changes: (book.changes || []).slice(-5),
    windows: book.peak ? book.peak.windows : DEFAULT_WINDOWS,
  }
}

module.exports = {
  load, save, seed, refresh, due, quote, resolveKey, entryAt, summary,
  isPeakTs, parseDeepseek, parseOpenRouter, todayKeyLocal, applyPrice,
  SEED_FROM, REFRESH_MS, FX_FALLBACK,
}
