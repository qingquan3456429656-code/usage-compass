// 在 NSIS 打包前，把应用 exe 的图标和版本信息写好。
// 机器上没有代码签名证书，electron-builder 的 rcedit 步骤会被跳过，这里用缓存里的 rcedit 补。
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

function findRcedit() {
  const override = process.env.RCEDIT
  if (override && fs.existsSync(override)) return override
  const cache = path.join(os.homedir(), 'AppData', 'Local', 'electron-builder', 'Cache', 'winCodeSign')
  if (!fs.existsSync(cache)) return null
  for (const dir of fs.readdirSync(cache)) {
    const file = path.join(cache, dir, 'rcedit-x64.exe')
    if (fs.existsSync(file)) return file
  }
  return null
}

exports.default = async function afterPack(context) {
  const exe = path.join(context.appOutDir, 'UsageCompass.exe')
  if (!fs.existsSync(exe)) return
  const rcedit = findRcedit()
  if (!rcedit) {
    console.warn('[afterPack] 没找到 rcedit，跳过图标/版本信息')
    return
  }
  const icon = path.join(context.packager.projectDir, 'build', 'icon.ico')
  const args = [
    exe,
    '--set-icon', icon,
    '--set-version-string', 'ProductName', '用量罗盘',
    '--set-version-string', 'FileDescription', '用量罗盘 · 本机 AI 用量与时长',
    '--set-version-string', 'CompanyName', 'Usage Compass',
    '--set-version-string', 'LegalCopyright', 'MIT License',
    '--set-version-string', 'OriginalFilename', 'UsageCompass.exe',
    '--set-file-version', context.packager.appInfo.version,
    '--set-product-version', context.packager.appInfo.version,
  ]
  execFileSync(rcedit, args, { stdio: 'inherit' })
  console.log('[afterPack] icon/version applied →', exe)
}
