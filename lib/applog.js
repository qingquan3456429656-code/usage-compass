'use strict'
// 打开时间的历史补录：软件自己写日志的，用日志里的时间戳还原「那天软件开着」的时段。
// 没有日志的软件补不了 —— 不编数。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const GAP_MS = 5 * 60 * 1000 // 日志里超过 5 分钟没动静，就当那一段关掉了
const MAX_FILE = 24 * 1024 * 1024

function dayKeyOf(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 时间戳数组 → 合并后的区间（毫秒）
function spansFromTimes(times) {
  const list = times.filter((t) => Number.isFinite(t)).sort((a, b) => a - b)
  const spans = []
  for (const t of list) {
    const last = spans[spans.length - 1]
    if (last && t - last[1] <= GAP_MS) last[1] = t
    else spans.push([t, t])
  }
  return spans
}

function byDayFromSpans(spans) {
  const byDay = {}
  const countByDay = {}
  for (const [start, end] of spans) {
    // 按本地午夜切开
    let cursor = start
    while (cursor <= end) {
      const d = new Date(cursor)
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
      const clipEnd = Math.min(end, nextMidnight - 1)
      const key = dayKeyOf(cursor)
      byDay[key] = (byDay[key] || 0) + Math.max(0, (clipEnd - cursor) / 1000)
      countByDay[key] = (countByDay[key] || 0) + 1
      if (clipEnd >= end) break
      cursor = nextMidnight
    }
  }
  for (const key of Object.keys(byDay)) byDay[key] = Math.round(byDay[key])
  return { byDay, countByDay }
}

function cachePath(dataDir) {
  return path.join(dataDir, 'applog-cache.json')
}

function loadCache(dataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(dataDir), 'utf8'))
    if (raw && raw.version === 1 && raw.files) return raw
  } catch (err) { /* 没有就算了 */ }
  return { version: 1, files: {} }
}

function saveCache(dataDir, cache) {
  try {
    const file = cachePath(dataDir)
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(cache))
    fs.renameSync(tmp, file)
  } catch (err) { /* 写不了不影响主流程 */ }
}

// 从一份文本日志里抓 ISO 时间戳（2026-11-26T19:25:08.183+08:00 / ...Z）
function timesOfFile(file) {
  let stat
  try { stat = fs.statSync(file) } catch (err) { return [] }
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_FILE) return []
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch (err) { return [] }
  const times = []
  const re = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))/g
  let m
  while ((m = re.exec(text)) !== null) {
    const t = Date.parse(m[1])
    if (Number.isFinite(t)) times.push(t)
  }
  return times
}

// 一份日志文件的时间戳进缓存（size+mtime 没变就不重读）
function spansOfCachedFile(cache, file) {
  let stat
  try { stat = fs.statSync(file) } catch (err) { return null }
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_FILE) return null
  const hit = cache.files[file]
  if (hit && hit.size === stat.size && hit.mtimeMs === Math.round(stat.mtimeMs) && Array.isArray(hit.spans)) return hit.spans
  const spans = spansFromTimes(timesOfFile(file))
  cache.files[file] = { size: stat.size, mtimeMs: Math.round(stat.mtimeMs), spans }
  return spans
}

function unionSpans(list) {
  const all = []
  for (const spans of list) for (const span of spans || []) all.push(span)
  all.sort((a, b) => a[0] - b[0])
  const out = []
  for (const [start, end] of all) {
    const last = out[out.length - 1]
    if (last && start <= last[1] + 1000) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

function walkFiles(root, filter, out = []) {
  let entries
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch (err) { return out }
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) walkFiles(full, filter, out)
    else if (entry.isFile() && filter(full)) out.push(full)
  }
  return out
}

// Trae：%APPDATA%\Trae CN\logs\<启动时间>\main.log，一行一个带时区的时间戳
function traeRuns(dataDir) {
  const cache = loadCache(dataDir)
  const root = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Trae CN', 'logs')
  const files = walkFiles(root, (f) => /[\\/]main\.log$/i.test(f))
  const spans = unionSpans(files.map((f) => spansOfCachedFile(cache, f) || []))
  saveCache(dataDir, cache)
  if (!spans.length) return null
  return Object.assign({ id: 'trae', label: 'Trae', spans, files: files.length }, byDayFromSpans(spans))
}

// Qoder：自己的 segments 日志（时间戳密集），复用 lib/qoderlog 的解析
function qoderRuns() {
  let mod
  try { mod = require('./qoderlog') } catch (err) { return null }
  let info
  try { info = mod.qoderActivity() } catch (err) { return null }
  if (!info || !info.byDay || !Object.keys(info.byDay).length) return null
  return { id: 'qoder', label: 'Qoder', byDay: info.byDay, countByDay: info.countByDay || {}, spans: info.spans || [], files: info.files || 0 }
}

// WorkBuddy：本地只存会话起止，手机上的对话也在里面
function workbuddyRuns() {
  let mod
  try { mod = require('./workbuddy') } catch (err) { return null }
  let info
  try { info = mod.workbuddyActivity() } catch (err) { return null }
  if (!info || !info.available || !info.byDay || !Object.keys(info.byDay).length) return null
  return { id: 'workbuddy', label: 'WorkBuddy', byDay: info.byDay, countByDay: info.countByDay || {}, spans: info.spans || [], files: info.sessions || 0 }
}

// 汇总所有能从日志里还原「打开时间」的软件
function backfill(dataDir) {
  const out = []
  const add = (item) => { if (item && item.byDay && Object.keys(item.byDay).length) out.push(item) }
  try { add(traeRuns(dataDir)) } catch (err) { /* 单个软件失败不影响别的 */ }
  try { add(qoderRuns()) } catch (err) { /* ignore */ }
  try { add(workbuddyRuns()) } catch (err) { /* ignore */ }
  return out
}

module.exports = { backfill, byDayFromSpans, spansFromTimes }
