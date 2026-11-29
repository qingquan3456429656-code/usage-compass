'use strict'
// Qoder（阿里那套 AI IDE）本地不写 token 数，但日志里有秒级时间戳：
//   ~/.qoder-cn/logs/sessions/<cwd>/<session-uuid>/segments/*.jsonl
// 每行 {"ts":"2026-11-26T23:41:36.427+08:00",...}
// 这里把时间戳按「间隔 >5 分钟断开」合并成活跃区间，再按本地日期切天，得到“使用时间”。
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const GAP_MS = 5 * 60 * 1000

function listSegments(root) {
  const out = []
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (err) { continue }
    for (const ent of entries) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) stack.push(full)
      else if (ent.isFile() && ent.name.endsWith('.jsonl') && full.includes(`${path.sep}segments${path.sep}`)) out.push(full)
    }
  }
  return out
}

function dayKeyOf(ts) {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function qoderActivity(home = os.homedir()) {
  const root = path.join(home, '.qoder-cn', 'logs', 'sessions')
  const files = listSegments(root)
  const times = []
  const sessions = new Set()
  for (const file of files) {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch (err) { continue }
    let hits = 0
    for (const line of text.split('\n')) {
      if (!line || line[0] !== '{' || !line.includes('"ts"')) continue
      let ts = 0
      try { ts = Date.parse(JSON.parse(line).ts) } catch (err) { continue }
      if (!Number.isFinite(ts) || ts <= 0) continue
      times.push(ts)
      hits += 1
    }
    if (hits) sessions.add(file.replace(/[\\/]segments[\\/].*$/, ''))
  }
  times.sort((a, b) => a - b)
  const byDay = {}
  const countByDay = {}
  const spans = []
  let start = 0
  let prev = 0
  for (const ts of times) {
    if (!start) { start = ts; prev = ts; continue }
    if (ts - prev > GAP_MS) {
      addSpan(byDay, start, prev, spans)
      start = ts
    }
    prev = ts
  }
  if (start && prev) addSpan(byDay, start, prev, spans)
  for (const file of files) countByDay[dayKeyOf(fs.statSync(file).mtimeMs)] = (countByDay[dayKeyOf(fs.statSync(file).mtimeMs)] || 0) + 1
  return { byDay, countByDay, spans, sessions: sessions.size, files: files.length, events: times.length }
}

function addSpan (byDay, from, to, spans) {
  // 区间按本地午夜切开
  let cursor = from
  let guard = 0
  while (cursor < to && guard < 1000) {
    guard += 1
    const d = new Date(cursor)
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const dayEnd = dayStart + 24 * 60 * 60 * 1000
    const clipEnd = Math.min(to, dayEnd)
    const key = dayKeyOf(cursor)
    byDay[key] = (byDay[key] || 0) + Math.max(0, (clipEnd - cursor) / 1000)
    if (spans && clipEnd > cursor) spans.push([cursor, clipEnd])
    cursor = clipEnd
  }
}

module.exports = { qoderActivity }
