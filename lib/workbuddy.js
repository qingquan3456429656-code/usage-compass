'use strict'
// WorkBuddy：手机和电脑同步的 AI 工作助手。
// 本机 workbuddy.db 里有会话表（sessions），每条有 created_at / updated_at / last_activity_at；
// 对话正文在云端，本地只留会话时间，所以这里用「会话开始 → 最后活动」推算使用时间，属于粗算。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const GAP_MS = 5 * 60 * 1000
const MAX_SESSION_MS = 4 * 3600 * 1000 // 一条会话跨过 4 小时，大概率是旧对话被重新打开，只取两头
const OPEN_TAIL_MS = 15 * 60 * 1000

function dbPath() {
  const home = process.env.USERPROFILE || os.homedir()
  return path.join(home, '.workbuddy', 'workbuddy.db')
}

function dayKeyOf(ts) {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function mergeSpans(spans) {
  const sorted = spans.slice().sort((a, b) => a[0] - b[0])
  const out = []
  for (const span of sorted) {
    const last = out[out.length - 1]
    if (last && span[0] - last[1] <= GAP_MS) last[1] = Math.max(last[1], span[1])
    else out.push([span[0], span[1]])
  }
  return out
}

function readSessions(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare(
      'SELECT id, title, status, created_at, updated_at, last_activity_at, model FROM sessions WHERE deleted_at IS NULL OR deleted_at = -1'
    ).all()
    let usage = []
    try {
      usage = db.prepare('SELECT session_id, updated_at, credit_json FROM session_usage').all()
    } catch (err) { usage = [] }
    return { rows, usage }
  } finally {
    try { db.close() } catch (err) { /* ignore */ }
  }
}

function workbuddyActivity() {
  const file = dbPath()
  if (!fs.existsSync(file)) return { available: false, note: '没有找到 WorkBuddy 数据目录', byDay: {}, countByDay: {}, byDayCredits: {}, credits: 0, sessions: 0, lastAt: 0 }
  let data
  try {
    data = readSessions(file)
  } catch (err) {
    return { available: false, note: 'WorkBuddy 数据库读不了：' + (err && err.message ? err.message : err), byDay: {}, countByDay: {}, byDayCredits: {}, credits: 0, sessions: 0, lastAt: 0 }
  }
  const usageAt = new Map()
  for (const row of data.usage || []) usageAt.set(String(row.session_id), Number(row.updated_at) || 0)

  // credit_json 在 session_usage 表里：{ "<requestId>": 积分 }
  const creditAt = new Map()
  for (const row of data.usage || []) {
    let sum = 0
    try {
      const cj = row.credit_json ? JSON.parse(String(row.credit_json)) : null
      if (cj && typeof cj === 'object') for (const v of Object.values(cj)) { const n = Number(v); if (Number.isFinite(n) && n > 0) sum += n }
    } catch (err) { sum = 0 }
    if (sum > 0) creditAt.set(String(row.session_id), sum)
  }
  const creditsOf = (id) => creditAt.get(id) || 0

  const spans = []
  const sessions = []
  let lastAt = 0
  for (const row of data.rows || []) {
    const start = Number(row.created_at) || 0
    const end = Math.max(Number(row.updated_at) || 0, Number(row.last_activity_at) || 0, usageAt.get(String(row.id)) || 0)
    if (!start || end <= start) continue
    sessions.push({ id: String(row.id), title: String(row.title || '').slice(0, 60), start, end, credits: creditsOf(String(row.id)) })
    lastAt = Math.max(lastAt, end)
    if (end - start > MAX_SESSION_MS) {
      // 旧对话被重新打开：只算开始那一下和最后那一下，别把中间的整段时间都算成在用
      spans.push([start, Math.min(start + OPEN_TAIL_MS, end)])
      spans.push([Math.max(end - OPEN_TAIL_MS, start), end])
    } else {
      spans.push([start, end])
    }
  }
  const merged = mergeSpans(spans)

  const byDay = {}
  const countByDay = {}
  for (const span of merged) {
    let cur = span[0]
    while (cur < span[1]) {
      const d = new Date(cur)
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
      const clipEnd = Math.min(span[1], nextMidnight)
      const key = dayKeyOf(cur)
      byDay[key] = (byDay[key] || 0) + (clipEnd - cur) / 1000
      cur = clipEnd
    }
  }
  for (const s of sessions) {
    const key = dayKeyOf(s.start)
    countByDay[key] = (countByDay[key] || 0) + 1
  }

  let creditsTotal = 0
  const byDayCredits = {}
  for (const s of sessions) {
    if (!s.credits) continue
    creditsTotal += s.credits
    const key = dayKeyOf(s.end)
    byDayCredits[key] = (byDayCredits[key] || 0) + s.credits
  }

  return {
    available: true,
    note: '按 WorkBuddy 会话记录的时间推算（正文在云端，本地只有起止时间），属于粗算。',
    sessions: sessions.length,
    credits: Math.round(creditsTotal * 100) / 100,
    byDayCredits,
    spans: merged,
    byDay,
    countByDay,
    lastAt,
    recent: sessions.sort((a, b) => b.end - a.end).slice(0, 5).map((s) => ({ title: s.title, start: s.start, end: s.end, seconds: Math.round((s.end - s.start) / 1000), credits: s.credits || 0 })),
  }
}

module.exports = { workbuddyActivity }
