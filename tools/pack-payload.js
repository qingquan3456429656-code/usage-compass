// 打包「轻量更新载荷」：把当前代码覆盖进已构建的 resources/app，再压成 tar.gz + payload.json
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')

const root = path.resolve(__dirname, '..')
const version = require(path.join(root, 'package.json')).version
const base = path.join(root, 'dist', 'win-unpacked', 'resources', 'app')
if (!fs.existsSync(base)) { console.error('缺少 ' + base + '，先跑一次完整打包'); process.exit(1) }

const items = ['package.json', 'main.js', 'preload.js', 'aggregator.js', 'lib', 'renderer', 'assets']
for (const item of items) {
  const from = path.join(root, item)
  const to = path.join(base, item)
  if (!fs.existsSync(from)) continue
  fs.cpSync(from, to, { recursive: true, force: true })
}

const asset = 'UsageCompass-' + version + '-app.tar.gz'
const out = path.join(root, 'dist', asset)
const tar = cp.spawnSync('tar.exe', ['-czf', out, '-C', base, '.'], { windowsHide: true })
if (tar.status !== 0) { console.error('tar 失败 ' + tar.status + ' ' + String(tar.stderr || '')); process.exit(1) }

const buf = fs.readFileSync(out)
const sha512 = crypto.createHash('sha512').update(buf).digest('base64')
const meta = { version, asset, size: buf.length, sha512, at: new Date().toISOString() }
fs.writeFileSync(path.join(root, 'dist', 'payload.json'), JSON.stringify(meta, null, 2))
console.log(asset + '  ' + (buf.length / 1048576).toFixed(2) + ' MB  ' + sha512.slice(0, 24) + '…')
