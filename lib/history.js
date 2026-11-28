'use strict'
// 浏览器历史里补录“AI 学习”时间：扫描 Edge / Chrome 的 History（先复制再读，读的是副本），
// 只挑标题或网址里带 AI 关键词的访问，按访问时长（有就取，没有就取到下一次访问的间隔）折算秒数。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { CATALOG } = require('./ai-catalog')

const AI_PATTERNS = [
  '\\bAI\\b', '\\bAGI\\b', '\\bLLM\\b', '\\bGPT\\b', 'ChatGPT', 'OpenAI', 'Claude', 'Gemini', 'Copilot', 'Cursor', 'Codex',
  'Midjourney', 'Stable\\s?Diffusion', 'ComfyUI', 'LoRA', 'ControlNet', 'SDXL', 'Flux', 'DALL', 'Sora',
  'DeepSeek', 'Ollama', 'LangChain', '\\bMCP\\b', '\\bRAG\\b', 'AIGC', '人工智能', '大模型', '模型训练', '机器学习',
  '深度学习', '神经网络', '强化学习', '微调', '推理模型', '智能体', '数字人', '多模态', '具身智能', '生成式',
  '提示词', '知识库', '向量库', '文生图', '图生图', '文生视频', '图生视频', '生成图', '生成视频', '语音克隆',
  '豆包', '通义', '千问', '文心', '智谱', '元宝', 'Kimi', '混元', '即梦', '可灵', '海螺', '剪映', '通义千问',
]
const AI_RE = new RegExp(AI_PATTERNS.join('|'), 'i')

const BROWSERS = [
  { id: 'edge', label: 'Edge', dir: path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'User Data', 'Default') },
  { id: 'chrome', label: 'Chrome', dir: path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'User Data', 'Default') },
]

const DOMAIN_RULES = [
  { re: /bilibili\.com|b23\.tv/i, source: 'bilibili', label: 'B 站' },
  { re: /mp\.weixin\.qq\.com|weixin\.qq\.com/i, source: 'wechat', label: '公众号' },
  { re: /youtube\.com|youtu\.be/i, source: 'youtube', label: 'YouTube' },
  { re: /zhihu\.com/i, source: 'zhihu', label: '知乎' },
  { re: /xiaohongshu\.com|xhslink/i, source: 'xhs', label: '小红书' },
  { re: /comfyui|127\.0\.0\.1:8188|localhost:8188/i, source: 'comfy', label: 'ComfyUI' },
]

function dayOf(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 名录里的网页版 AI 平台：命中域名就算 AI 访问，顺便给它一个正确的名字
const WEB_KINDS = new Set(['chat', 'search', 'ide', 'local', 'image', 'video', 'audio', 'agent', 'platform'])
const CATALOG_WEB = []
for (const c of CATALOG) {
  if (!WEB_KINDS.has(c.kind)) continue
  for (const d of c.domains) {
    const host = String(d).split('/')[0].toLowerCase()
    if (host.length < 4) continue
    CATALOG_WEB.push({ host, source: c.id, label: c.label })
  }
}
function catalogRule(url) {
  try {
    const host = new URL(url).hostname.toLowerCase()
    for (const r of CATALOG_WEB) if (host === r.host || host.endsWith('.' + r.host)) return r
  } catch (e) { /* 不是合法 URL */ }
  return null
}

function browserSource(url = '') {
  for (const rule of DOMAIN_RULES) if (rule.re.test(url)) return rule
  const c = catalogRule(url)
  if (c) return c
  return { source: 'web', label: '网页' }
}

function loadSqlite() {
  try { return require('node:sqlite').DatabaseSync } catch (err) { return null }
}

// 浏览器开着时 History 被独占，复制一份再读
function snapshotDb(file) {
  if (!fs.existsSync(file)) return null
  const copy = path.join(os.tmpdir(), 'uc-hist-' + path.basename(path.dirname(path.dirname(file))) + '-' + Date.now() + '.db')
  fs.copyFileSync(file, copy)
  return copy
}

function parseBrowser(browser, options = {}) {
  const DatabaseSync = loadSqlite()
  if (!DatabaseSync) return { source: browser.id, label: browser.label, available: false, note: '当前 Node 不支持 node:sqlite', days: new Map() }
  const file = path.join(browser.dir, 'History')
  let copy = null
  try {
    copy = snapshotDb(file)
    if (!copy) return { source: browser.id, label: browser.label, available: false, note: '没有找到浏览器历史文件', days: new Map() }
    const db = new DatabaseSync(copy, { readOnly: true })
    // visit_time 是 1601 纪元的微秒数，除以 1000 再减偏移就是毫秒；大整数交给 SQLite 算，避免 JS 溢出
    const rows = db.prepare(
      'SELECT urls.url AS url, COALESCE(urls.title, \'\') AS title, ' +
      'visits.visit_time / 1000 - 11644473600000 AS ms, visits.visit_duration / 1000 AS durMs ' +
      'FROM visits JOIN urls ON urls.id = visits.url ORDER BY visits.visit_time ASC'
    ).all()
    db.close()
    const days = new Map()
    const from = options.from ? new Date(options.from + 'T00:00:00').getTime() : 0
    let matched = 0
    let seconds = 0
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      const title = String(row.title || '')
      const url = String(row.url || '')
      const byDomain = catalogRule(url)
      if (!byDomain && !AI_RE.test(title) && !AI_RE.test(url)) continue
      const ms = Number(row.ms)
      if (!Number.isFinite(ms) || ms < from) continue
      // 有访问时长就用它，没有就用到下一次访问的间隔（最多 5 分钟）
      let dur = Number(row.durMs) || 0
      if (dur <= 0) {
        const next = rows[i + 1] ? Number(rows[i + 1].ms) : 0
        dur = next > ms ? Math.min(next - ms, 5 * 60 * 1000) : 60 * 1000
      }
      dur = Math.max(1000, Math.min(dur, 30 * 60 * 1000))
      const secs = Math.round(dur / 1000)
      const key = dayOf(ms)
      const day = days.get(key) || { seconds: 0, items: {} }
      days.set(key, day)
      day.seconds += secs
      const src = browserSource(url)
      const itemKey = src.source + '|' + (title || url).slice(0, 120)
      const item = day.items[itemKey] || { title: (title || url).slice(0, 120), source: src.source, label: src.label, seconds: 0, count: 0, firstAt: ms, lastAt: ms }
      item.seconds += secs
      item.count += 1
      item.lastAt = Math.max(item.lastAt, ms)
      day.items[itemKey] = item
      matched += 1
      seconds += secs
    }
    return { source: browser.id, label: browser.label, available: true, days, matched, seconds, note: rows.length + ' 条浏览记录' }
  } catch (err) {
    return { source: browser.id, label: browser.label, available: false, note: err.message, days: new Map() }
  } finally {
    if (copy) { try { fs.unlinkSync(copy) } catch (e) { /* 临时文件删不掉没关系 */ } }
  }
}

module.exports = { parseBrowser, BROWSERS, AI_RE, dayOf }
