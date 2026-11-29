// 手动补录云端账号用量（手机端、其他设备、云端账号总量等）
// 文件：%APPDATA%\usage-compass\data\manual.json
// {
//   "workbuddy": { "credits": 1200, "note": "手机端 11 月", "cnyPerCredit": 0.0495 },
//   "qoder":     { "seconds": 3600, "note": "网页版", "credits": 0 }
// }
const fs = require('node:fs')
const path = require('node:path')

function read(dataDir) {
  const file = path.join(dataDir, 'manual.json')
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch (err) { return { file, items: [] } }
  let obj
  try { obj = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch (err) { return { file, items: [], error: 'manual.json 不是合法 JSON' } }
  const items = []
  for (const [id, v] of Object.entries(obj || {})) {
    if (!v || typeof v !== 'object') continue
    const credits = Number(v.credits) || 0
    const seconds = Number(v.seconds) || 0
    if (!credits && !seconds) continue
    items.push({
      id,
      credits,
      seconds,
      cnyPerCredit: Number(v.cnyPerCredit) || 0,
      plan: typeof v.plan === 'string' ? v.plan : '',
      note: typeof v.note === 'string' ? v.note : '',
    })
  }
  return { file, items }
}

module.exports = { read }
