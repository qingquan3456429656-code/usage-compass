'use strict'
// 读 Windows 装机日期（注册表 InstallDate，Unix 秒），作为所有统计的起点
const { execFileSync } = require('node:child_process')

let cached = null
let tried = false

function dayKey(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function installDayOf() {
  if (tried) return cached
  tried = true
  try {
    const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', '/v', 'InstallDate'], { encoding: 'utf8', timeout: 5000 })
    const m = out.match(/InstallDate\s+REG_DWORD\s+0x([0-9a-f]+)/i)
    if (m) {
      const sec = parseInt(m[1], 16)
      if (sec > 1600000000 && sec < 2000000000) cached = dayKey(sec * 1000)
    }
  } catch (err) { /* 读不到就退化成数据最早那天 */ }
  return cached
}

module.exports = { installDayOf }
