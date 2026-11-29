const { app, BrowserWindow, ipcMain, shell, screen, dialog, Tray, Menu, globalShortcut, nativeImage } = require('electron')

// 透明无边框窗口在 Windows 上会被 DWM 判定为“被遮挡”，Chromium 随即停止绘制，
// 表现就是：进程在、页面有内容、但桌面上什么都看不到（像卡死）。这三行关掉遮挡检测/后台节流。
// GPU 本身是正常的：getGPUInfo('complete') 显示 gl=(egl-angle,d3d11)、RTX 5070 Ti、skia=GaneshGL、DirectComposition=true。
// 不要用 getGPUInfo('basic') 判断——它只回占位值（gl=none、所有适配器 inactive），会误判成“GPU 没起来”。
// 动画的开销来自每帧把 640×432 视频合成进透明分层窗口（gpu-process + renderer 各约 10–14% 单核），不是 GPU 缺失。
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const fsp = fs.promises
const os = require('node:os')

const APP_DIR = __dirname

// 固定 userData 目录，避免中文 productName 生成难用的路径
app.setName('usage-compass')
app.setPath('userData', path.join(app.getPath('appData'), 'usage-compass'))
const DATA_DIR = path.join(app.getPath('userData'), 'data')
const STATE_FILE = path.join(app.getPath('userData'), 'window-state.json')
const SNAPSHOT_FILE = path.join(DATA_DIR, 'snapshot.json')
const LOG_FILE = path.join(app.getPath('userData'), 'lifecycle.log')

function logLife(text) {
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true })
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${text}\n`, 'utf8')
  } catch (err) { /* 忽略 */ }
}
const AGGREGATOR = path.join(APP_DIR, 'aggregator.js')

const WIDTH = 360
const MIN_WIDTH = 320
const MAX_WIDTH = 1080
const WIDE_WIDTH = 880
const HEIGHT = 616
const COMPACT_HEIGHT = 72
function compactHeight () {
  const css = Number(state.compactHeight) || COMPACT_HEIGHT
  return Math.max(56, Math.round(css * (Number(state.zoom) || 1)))
}
const MIN_HEIGHT = 220
const TOPMOST_LEVEL = process.platform === 'darwin' ? 'floating' : 'screen-saver'
let topmostTimer = null
let tray = null

let win = null
let aggregator = null
let watcher = null
let lastPayloadAt = 0
let quitting = false

const state = {
  x: null,
  y: null,
  width: WIDTH,
  narrowWidth: WIDTH,
  wide: false,
  pinned: true,
  compact: false,
  height: HEIGHT,
  zoom: 1,
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    if (raw && typeof raw === 'object') {
      if (Number.isFinite(raw.x)) state.x = Math.round(raw.x)
      if (Number.isFinite(raw.y)) state.y = Math.round(raw.y)
      if (Number.isFinite(raw.width)) state.width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(raw.width)))
      state.pinned = raw.pinned !== false
      state.compact = raw.compact === true
      if (Number.isFinite(raw.height)) state.height = Math.max(MIN_HEIGHT, Math.round(raw.height))
      if (Number.isFinite(raw.compactHeight)) state.compactHeight = Math.min(240, Math.max(56, Math.round(raw.compactHeight)))
      if (Number.isFinite(raw.compactWidth)) state.compactWidth = Math.min(560, Math.max(240, Math.round(raw.compactWidth)))
      state.wide = raw.wide === true
      if (Number.isFinite(raw.narrowWidth)) state.narrowWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(raw.narrowWidth)))
      if (Number.isFinite(raw.zoom)) state.zoom = Math.min(1.2, Math.max(0.85, Math.round(raw.zoom * 100) / 100))
    }
  } catch (err) { /* 第一次运行没有状态文件 */ }
}

function saveState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8')
  } catch (err) { /* 忽略写入失败 */ }
}

function defaultPosition() {
  const area = screen.getPrimaryDisplay().workArea
  return {
    x: area.x + area.width - state.width - 24,
    y: area.y + 48,
  }
}

function clampToDisplay(x, y, height) {
  const h = height || HEIGHT
  const w = state.width || WIDTH
  const displays = screen.getAllDisplays()
  for (const display of displays) {
    const area = display.workArea
    const fits = x >= area.x && x + w <= area.x + area.width && y >= area.y && y + h <= area.y + area.height
    if (fits) return { x, y }
  }
  return defaultPosition()
}

function createWindow() {
  if (!Number.isFinite(state.x) || !Number.isFinite(state.y)) {
    const fallback = defaultPosition()
    state.x = fallback.x
    state.y = fallback.y
  }
  const initialHeight = state.compact ? compactHeight() : Math.max(MIN_HEIGHT, state.height || HEIGHT)
  const pos = clampToDisplay(state.x, state.y, initialHeight)
  state.x = pos.x
  state.y = pos.y

  win = new BrowserWindow({
    width: state.compact ? (state.compactWidth || state.narrowWidth || WIDTH) : (state.wide ? Math.min(MAX_WIDTH, Math.max(760, WIDE_WIDTH)) : state.width),
    height: initialHeight,
    x: state.x,
    y: state.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: state.pinned,
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })

  win.setAlwaysOnTop(state.pinned, TOPMOST_LEVEL)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.loadFile(path.join(APP_DIR, 'renderer', 'index.html'))
  win.webContents.on('did-finish-load', () => { try { win.webContents.setZoomFactor(state.zoom) } catch (err) { /* 忽略 */ } })

  // 置顶看门狗：WS_EX_TOPMOST 只是样式位，别的置顶窗口（DSH 自己也是 Electron）会压上来。
  // 每 3 秒重新声明一次置顶带，保证挂件始终压在最上面（dsh-pet 也是这么干的）。
  topmostTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !state.pinned || state.compact === undefined) return
    if (!win.isVisible()) return
    try { win.setAlwaysOnTop(true, TOPMOST_LEVEL); win.moveTop() } catch (err) { /* 忽略 */ }
  }, 3000)
  win.once('ready-to-show', () => {
    logLife('ready-to-show bounds=' + JSON.stringify(win.getBounds()))
    win.showInactive()
  })
  win.on('moved', () => {
    if (!win) return
    const [x, y] = win.getPosition()
    state.x = x
    state.y = y
    saveState()
  })
  win.on('closed', () => {
    logLife('window closed')
    win = null
  })
  win.on('unresponsive', () => logLife('window unresponsive'))
  win.webContents.on('render-process-gone', (_event, details) => logLife('render-process-gone ' + JSON.stringify(details)))
  win.webContents.on('did-fail-load', (_event, code, desc) => logLife('did-fail-load ' + code + ' ' + desc))
  win.on('restore', () => {})
  // 关掉窗口 = 退出这个挂件
  win.on('close', () => { quitting = true })
}

// 采集器直接跑在 Electron 自带的 Node 里（ELECTRON_RUN_AS_NODE=1），
// 这样分发给别人时不需要对方装 Node.js，版本也永远和主程序一致。
function nodeExecutable() {
  return process.execPath
}

function startAggregator() {
  if (aggregator) return
  const args = [AGGREGATOR, '--out', SNAPSHOT_FILE, '--dir', DATA_DIR, '--interval', '15000']
  try {
    aggregator = spawn(nodeExecutable(), args, {
      cwd: APP_DIR,
      windowsHide: true,
      env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    aggregator = null
    return
  }
  aggregator.stdout.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text) console.log('[aggregator]', text.slice(0, 400))
  })
  aggregator.stderr.on('data', (chunk) => {
    const text = String(chunk).trim()
    if (text) console.error('[aggregator:err]', text.slice(0, 800))
  })
  aggregator.on('exit', (code) => {
    logLife('aggregator exit ' + code)
    aggregator = null
    if (quitting) return
    console.error('[aggregator] exited', code, '→ 3 秒后重启')
    setTimeout(() => { if (!quitting) startAggregator() }, 3000)
  })
}

function stopAggregator() {
  if (!aggregator) return
  try { aggregator.kill() } catch (err) { /* 已退出 */ }
  aggregator = null
}

function readSnapshot() {
  try {
    const raw = fs.readFileSync(SNAPSHOT_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch (err) {
    return null
  }
}

function pushSnapshot(force) {
  if (!win || win.isDestroyed()) return
  const payload = readSnapshot()
  if (!payload) return
  const at = Number(payload.generatedAt) || 0
  if (!force && at === lastPayloadAt) return
  lastPayloadAt = at
  try { win.webContents.send('compass:snapshot', payload) } catch (err) { /* 渲染层还没就绪 */ }
}

function startWatcher() {
  if (watcher) return
  watcher = setInterval(() => pushSnapshot(false), 2000)
}

const origQuit = app.quit.bind(app)
app.quit = function quitTraced(...args) {
  const stack = new Error('quit').stack || ''
  logLife('quit() from ' + stack.split('\n').slice(1, 6).join(' | '))
  return origQuit(...args)
}

process.on('uncaughtException', (err) => logLife('uncaughtException ' + (err && err.stack ? err.stack : String(err))))
process.on('unhandledRejection', (err) => logLife('unhandledRejection ' + (err && err.stack ? err.stack : String(err))))
app.on('child-process-gone', (_event, details) => logLife('child-process-gone ' + JSON.stringify(details)))
app.on('will-quit', () => logLife('will-quit'))
app.on('before-quit', () => logLife('before-quit'))
app.on('window-all-closed', () => logLife('window-all-closed'))

function toggleVisible() {
  if (!win || win.isDestroyed()) return
  if (win.isVisible()) {
    win.hide()
    setTimeout(() => { logLife('tray hide ok=' + (win && win.isVisible())) }, 120)
  } else {
    win.showInactive()
    if (state.pinned) { try { win.setAlwaysOnTop(true, TOPMOST_LEVEL); win.moveTop() } catch (err) { /* 忽略 */ } }
    logLife('tray show')
  }
  refreshTrayMenu()
}

function resetPosition() {
  if (!win || win.isDestroyed()) return
  const area = screen.getPrimaryDisplay().workArea
  const b = win.getBounds()
  const y = Math.min(b.y, area.y + 48)
  const x = Math.max(area.x, area.x + area.width - b.width - 24)
  win.setBounds({ x, y, width: b.width, height: b.height })
  state.x = x
  state.y = y
  saveState()
  logLife('tray reset pos ' + x + ',' + y)
}

function setPinnedFromTray(next) {
  state.pinned = !!next
  saveState()
  if (win && !win.isDestroyed()) {
    try {
      win.setAlwaysOnTop(state.pinned, TOPMOST_LEVEL)
      if (state.pinned) win.moveTop()
    } catch (err) { /* 忽略 */ }
    try { win.webContents.send('compass:pin-changed', state.pinned) } catch (err) { /* 忽略 */ }
  }
  refreshTrayMenu()
}

function trayMenuTemplate() {
  return [
    { label: '显示 / 隐藏（Alt+Shift+U）', click: toggleVisible },
    { label: state.compact ? '展开卡片' : '收起成小条', click: () => { try { win.webContents.send('compass:toggle-compact') } catch (err) { /* 忽略 */ } } },
    { type: 'separator' },
    { label: '始终置顶', type: 'checkbox', checked: !!state.pinned, click: (item) => setPinnedFromTray(item.checked) },
    { label: '回到右上角', click: resetPosition },
    { label: '刷新数据', click: () => pushSnapshot(true) },
    { label: '打开数据文件夹', click: () => shell.openPath(DATA_DIR) },
    { type: 'separator' },
    { label: '检查更新（v' + app.getVersion() + '）', click: () => { manualCheck() } },
    { label: '退出用量罗盘', click: () => { quitting = true; app.quit() } },
  ]
}

function refreshTrayMenu() {
  if (!tray) return
  try { tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate())) } catch (err) { /* 忽略 */ }
}

function createTray() {
  try {
    const iconPath = path.join(APP_DIR, 'assets', 'tray.png')
    const img = nativeImage.createFromPath(iconPath)
    tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img)
    tray.setToolTip('用量罗盘 · 点一下显示/隐藏')
    refreshTrayMenu()
    tray.on('click', toggleVisible)
  } catch (err) {
    logLife('tray failed ' + (err && err.message))
  }
}

let updater = null
let updateCheckedOnce = false
let pendingInstaller = null

function updaterDialog (info) {
  return dialog.showMessageBox(win || undefined, {
    type: 'info',
    title: '用量罗盘有新版本',
    message: 'v' + info.version + ' 已下载好',
    detail: '现在重启就会用上新版；点“稍后”会在你退出程序时自动装上。',
    buttons: ['立即重启更新', '稍后'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  }).then((r) => {
    if (r.response === 0) {
      try { updater.quitAndInstall(false, true) } catch (err) { logLife('quitAndInstall fail ' + (err && err.message)) }
    }
  })
}

function setupUpdater () {
  if (!app.isPackaged) { logLife('updater skipped: dev/source mode'); return }
  if (process.env.PORTABLE_EXECUTABLE_FILE) { logLife('updater skipped: portable build'); return }
  try {
    updater = require('electron-updater').autoUpdater
  } catch (err) {
    logLife('updater load fail ' + (err && err.message))
    return
  }
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.logger = {
    info () {},
    warn () {},
    debug () {},
    error (...args) { logLife('updater ' + args.map((x) => (x && x.message) || String(x)).join(' ')) },
  }
  updater.on('error', (err) => { logLife('updater error ' + (err && err.message)); payloadCheck().then((ok) => { if (!ok) return fallbackCheck() }).catch(() => {}) })
  updater.on('update-available', (info) => logLife('update available ' + info.version))
  updater.on('update-not-available', () => { logLife('update none (current ' + app.getVersion() + ')'); updateCheckedOnce = true })
  updater.on('download-progress', (p) => { if (p && p.percent) logLife('update downloading ' + Math.round(p.percent) + '%') })
  updater.on('update-downloaded', (info) => {
    logLife('update downloaded ' + info.version)
    updateCheckedOnce = true
    if (state.updates === false) return
    updaterDialog(info)
  })
  const fullCheck = () => {
    updater.checkForUpdates().catch((err) => { logLife('check fail ' + (err && err.message)); fallbackCheck().catch(() => {}) })
  }
  // 先轻量：有 payload 就只用 payload（约 5 MB）；没有才走完整安装包
  const check = () => {
    payloadCheck().then((handled) => { if (!handled) fullCheck() }).catch(() => fullCheck())
  }
  setTimeout(check, 8000)
  const timer = setInterval(check, 6 * 60 * 60 * 1000)
  if (timer.unref) timer.unref()
}

const UPDATE_REPO = 'qingquan3456429656-code/usage-compass'
let fallbackTried = false

function isNewer (a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] || 0
    const y = pb[i] || 0
    if (x > y) return true
    if (x < y) return false
  }
  return false
}

async function relAsset (name, accept) {
  const rel = await fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', {
    headers: { 'user-agent': 'usage-compass', accept: 'application/vnd.github+json' },
  })
  if (!rel.ok) throw new Error('release api ' + rel.status)
  const body = await rel.json()
  const asset = (body.assets || []).find((a) => a.name === name)
  if (!asset) throw new Error('asset missing ' + name)
  const res = await fetch(asset.url, { headers: { accept: accept || 'application/octet-stream', 'user-agent': 'usage-compass' }, redirect: 'follow' })
  if (!res.ok) throw new Error('asset ' + name + ' ' + res.status)
  return { version: String(body.tag_name || '').replace(/^v/, ''), res, asset }
}

let latestCache = null

async function latestRelease () {
  if (latestCache && Date.now() - latestCache.at < 5 * 60 * 1000) return latestCache.body
  const res = await fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', {
    headers: { 'user-agent': 'usage-compass', accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(25000),
  })
  if (!res.ok) throw new Error('release api ' + res.status)
  const body = await res.json()
  latestCache = { at: Date.now(), body }
  return body
}

async function downloadToFile (asset, target, onPct) {
  const res = await fetch(asset.url, {
    headers: { accept: 'application/octet-stream', 'user-agent': 'usage-compass' },
    redirect: 'follow',
    signal: AbortSignal.timeout(90 * 60 * 1000),
  })
  if (!res.ok) throw new Error('asset http ' + res.status)
  const total = Number(res.headers.get('content-length')) || Number(asset.size) || 0
  const hash = require('node:crypto').createHash('sha512')
  let got = 0
  let lastPct = -1
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(target)
    ws.on('error', reject)
    ;(async () => {
      try {
        for await (const chunk of res.body) {
          got += chunk.length
          hash.update(chunk)
          if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r))
          if (total) {
            const pct = Math.floor((got / total) * 100)
            if (pct >= lastPct + 5) {
              lastPct = pct
              logLife('update dl ' + pct + '%')
              if (onPct) onPct(pct)
            }
          }
        }
        ws.end(resolve)
      } catch (err) {
        ws.destroy()
        reject(err)
      }
    })()
  })
  return { bytes: got, sha: hash.digest('base64') }
}

let payloadBusy = false
async function payloadCheck (opts) {
  if (!app.isPackaged) return false
  if (process.env.PORTABLE_EXECUTABLE_FILE) { logLife('payload skipped: portable'); return false }
  if (payloadBusy) { logLife('payload busy, skip'); return true }
  payloadBusy = true
  try {
    const rel = await latestRelease()
    const assets = rel.assets || []
    const metaAsset = assets.find((a) => a.name === 'payload.json')
    if (!metaAsset) { logLife('payload meta missing'); return false }
    const metaRes = await fetch(metaAsset.url, { headers: { accept: 'application/octet-stream', 'user-agent': 'usage-compass' }, redirect: 'follow', signal: AbortSignal.timeout(25000) })
    if (!metaRes.ok) throw new Error('payload meta ' + metaRes.status)
    const meta = JSON.parse(await metaRes.text())
    const version = String(meta.version || rel.tag_name || '').replace(/^v/, '')
    if (!version) return false
    if (!isNewer(version, app.getVersion())) {
      logLife('payload none (current ' + app.getVersion() + ')')
      if (opts && opts.manual) await dialog.showMessageBox(win || undefined, { type: 'info', title: '检查更新', message: '已经是最新版 v' + app.getVersion(), buttons: ['好'], noLink: true })
      return false
    }
    const size = Number(meta.size) || 0
    const mb = (size / 1048576).toFixed(1)
    logLife('payload available ' + version + ' bytes=' + size)
    if (opts && opts.silent) return true
    const auto = process.env.USAGE_COMPASS_PAYLOAD_AUTO === '1'
    const asset = assets.find((a) => a.name === meta.asset)
    if (!asset) throw new Error('payload asset missing ' + meta.asset)
    const target = path.join(os.tmpdir(), 'usage-compass-app-' + version + '-' + Date.now() + '.tar.gz')
    const got = await downloadToFile(asset, target, (pct) => {
      try { if (tray) tray.setToolTip('用量罗盘 · 下载更新 ' + pct + '%') } catch (err) { /* 忽略 */ }
    })
    if (size && got.bytes !== size) throw new Error('payload size mismatch ' + got.bytes + '/' + size)
    if (meta.sha512 && got.sha !== meta.sha512) throw new Error('payload sha512 mismatch')
    const resDir = process.resourcesPath
    const newDir = path.join(resDir, 'app.new')
    await fsp.rm(newDir, { recursive: true, force: true })
    await fsp.mkdir(newDir, { recursive: true })
    const code = await new Promise((resolve) => {
      const p = spawn('tar.exe', ['-xzf', target, '-C', newDir], { windowsHide: true })
      p.on('exit', (c) => resolve(c))
      p.on('error', () => resolve(-1))
    })
    if (code !== 0) throw new Error('payload extract exit ' + code)
    if (!fs.existsSync(path.join(newDir, 'package.json')) || !fs.existsSync(path.join(newDir, 'main.js'))) throw new Error('payload invalid')
    const script = path.join(resDir, 'swap-on-exit.cmd')
    const lines = [
      '@echo off',
      'setlocal',
      'cd /d "%~dp0"',
      'set tries=0',
      ':waitapp',
      'ping -n 2 127.0.0.1 >nul',
      'if exist "app.old" rmdir /s /q "app.old" >nul 2>&1',
      'move /y "app" "app.old" >nul 2>&1',
      'if not errorlevel 1 goto swapped',
      'set /a tries+=1',
      'if %tries% lss 60 goto waitapp',
      'exit /b 1',
      ':swapped',
      'move /y "app.new" "app" >nul 2>&1',
      'if errorlevel 1 (if exist "app.old" move /y "app.old" "app" >nul 2>&1) & exit /b 1',
      'rmdir /s /q "app.old" >nul 2>&1',
      'exit /b 0',
      '',
    ]
    fs.writeFileSync(script, lines.join('\r\n'), 'utf8')
    state.pendingSwap = { version, script }
    saveState()
    logLife('payload staged ' + version + ' bytes=' + got.bytes)
    try { if (tray) tray.setToolTip('用量罗盘 · v' + version + ' 已就绪，退出时更新') } catch (err) { /* 忽略 */ }
    if (auto) {
      quitting = true
      spawn('cmd.exe', ['/c', script], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      setTimeout(() => app.quit(), 300)
    } else if (opts && opts.manual) {
      await dialog.showMessageBox(win || undefined, { type: 'info', title: '更新已就绪', message: 'v' + version + ' 已下载并准备好', detail: '下次退出程序时会自动换成新版，下次打开就是新版本。', buttons: ['好'], noLink: true })
    }
    return true
  } catch (err) {
    logLife('payload fail ' + (err && err.message))
    if (opts && opts.manual) await dialog.showMessageBox(win || undefined, { type: 'warning', title: '检查更新', message: '轻量更新检查失败', detail: String((err && err.message) || err), buttons: ['好'], noLink: true })
    return false
  } finally {
    payloadBusy = false
  }
}

async function fallbackCheck (opts) {
  if (fallbackTried && !(opts && opts.force)) return
  fallbackTried = true
  try {
    const meta = await relAsset('latest.yml')
    const yml = await meta.res.text()
    const latest = /version:\s*([0-9.]+)/.exec(yml)
    const version = (latest && latest[1]) || meta.version
    if (!version || !isNewer(version, app.getVersion())) {
      logLife('fallback update none (current ' + app.getVersion() + ')')
      if (opts && opts.manual) await dialog.showMessageBox(win || undefined, { type: 'info', title: '检查更新', message: '已经是最新版 v' + app.getVersion(), buttons: ['好'], noLink: true })
      return
    }
    logLife('fallback update available ' + version)
    const dayKey = new Date().toISOString().slice(0, 10)
    const skipKey = version + '@' + dayKey
    if (state.updateSkip === skipKey) { logLife('fallback prompt skipped (already asked today)'); return }
    const pick = await dialog.showMessageBox(win || undefined, {
      type: 'info',
      title: '发现新版本',
      message: 'v' + version + ' 可以更新',
      detail: '当前网络直连 GitHub 很慢，100 MB 左右的安装包可能要几十分钟。\n建议点「打开发布页」手动下载；也可以点「后台下载」让它慢慢下完自动安装。',
      buttons: ['打开发布页', '后台下载', '稍后'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    if (pick.response === 0) {
      shell.openExternal('https://github.com/qingquan3456429656-code/usage-compass/releases/latest')
      return
    }
    if (pick.response !== 1) {
      state.updateSkip = skipKey
      saveState()
      return
    }
    const setupName = /url:\s*(UsageCompass-Setup-[0-9.]+\.exe)/.exec(yml)
    if (!setupName) throw new Error('setup asset missing')
    const shaLine = /sha512:\s*([A-Za-z0-9+/=]+)/.exec(yml)
    const sizeLine = /size:\s*([0-9]+)/.exec(yml)
    const releaseBody = await latestRelease()
    const setupAsset = (releaseBody.assets || []).find((a) => a.name === setupName[1])
    if (!setupAsset) throw new Error('release asset missing ' + setupName[1])
    const target = path.join(os.tmpdir(), setupName[1])
    logLife('fallback download start ' + setupName[1] + ' bytes=' + (sizeLine ? sizeLine[1] : '?'))
    const got = await downloadToFile(setupAsset, target, (pct) => {
      try { if (tray) tray.setToolTip('用量罗盘 · 下载更新 ' + pct + '%') } catch (err) { /* 忽略 */ }
    })
    if (sizeLine && got.bytes !== Number(sizeLine[1])) throw new Error('size mismatch ' + got.bytes + '/' + sizeLine[1])
    if (shaLine && got.sha !== shaLine[1]) throw new Error('sha512 mismatch')
    logLife('fallback update downloaded ' + target + ' bytes=' + got.bytes)
    try { if (tray) tray.setToolTip('用量罗盘 · 正在安装更新…') } catch (err) { /* 忽略 */ }
    pendingInstaller = target
    quitting = true
    setTimeout(() => app.quit(), 500)
  } catch (err) {
    logLife('fallback fail ' + (err && err.message))
    if (opts && opts.manual) await dialog.showMessageBox(win || undefined, { type: 'warning', title: '检查更新', message: '检查失败', detail: String((err && err.message) || err), buttons: ['好'], noLink: true })
  }
}

async function manualCheck () {
  if (!updater) {
    const r = await dialog.showMessageBox(win || undefined, {
      type: 'info',
      title: '检查更新',
      message: '当前是源码运行版（v' + app.getVersion() + '）',
      detail: '自动更新只对安装版生效。要传给朋友或想用自动更新，请下载安装版：\nhttps://github.com/qingquan3456429656-code/usage-compass/releases/latest',
      buttons: ['打开下载页', '关闭'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    if (r.response === 0) shell.openExternal('https://github.com/qingquan3456429656-code/usage-compass/releases/latest')
    return
  }
  try {
    const info = await updater.checkForUpdates()
    if (info && info.updateInfo && info.updateInfo.version === app.getVersion()) {
      await dialog.showMessageBox(win || undefined, { type: 'info', title: '检查更新', message: '已经是最新版 v' + app.getVersion(), buttons: ['好'], noLink: true })
    }
  } catch (err) {
    logLife('manual check fail ' + (err && err.message))
    const ok = await payloadCheck({ manual: true })
    if (!ok) await fallbackCheck({ force: true, manual: true })
  }
}

function registerShortcut() {
  try {
    const ok = globalShortcut.register('Alt+Shift+U', toggleVisible)
    logLife('shortcut Alt+Shift+U=' + ok)
  } catch (err) {
    logLife('shortcut failed ' + (err && err.message))
  }
}

app.on('will-quit', () => {
  if (state.pendingSwap && state.pendingSwap.script) {
    try {
      spawn('cmd.exe', ['/c', state.pendingSwap.script], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      logLife('payload swap on quit ' + state.pendingSwap.version)
    } catch (err) { logLife('payload swap spawn fail ' + (err && err.message)) }
  }
  if (!pendingInstaller) return
  const file = pendingInstaller
  pendingInstaller = null
  try {
    const child = spawn(file, ['/S'], { detached: true, stdio: 'ignore' })
    child.on('exit', () => {
      try { spawn(process.execPath, [], { detached: true, stdio: 'ignore' }).unref() } catch (err) { /* 忽略 */ }
    })
    child.on('error', (err) => logLife('installer fail ' + (err && err.message)))
    child.unref()
  } catch (err) {
    logLife('installer spawn fail ' + (err && err.message))
  }
})

app.setAppUserModelId('local.usage-compass')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (win) {
      win.showInactive()
      win.focus()
    }
  })

  app.whenReady().then(() => {
  try {
    const pending = state.pendingSwap
    if (pending && pending.version === app.getVersion()) {
      state.pendingSwap = null
      saveState()
      logLife('payload applied ' + app.getVersion())
    }
    const newDir = path.join(process.resourcesPath, 'app.new')
    if (pending && pending.version === app.getVersion() && fs.existsSync(newDir)) fs.rmSync(newDir, { recursive: true, force: true })
  } catch (err) { logLife('payload settle fail ' + (err && err.message)) }
    logLife('ready')
    loadState()
    fs.mkdirSync(DATA_DIR, { recursive: true })
    createWindow()
    createTray()
    startAggregator()
    startWatcher()
    setupUpdater()
    const disp = screen.getPrimaryDisplay()
    logLife('bounds=' + JSON.stringify(win.getBounds()) + ' scale=' + disp.scaleFactor + ' workArea=' + JSON.stringify(disp.workArea) + ' displays=' + screen.getAllDisplays().length)

    // 全局快捷键：Alt+Shift+U 显示/隐藏挂件（隐藏后也能叫回来，不怕被全屏窗口盖住）
    registerShortcut()

    // 首帧：等聚合器先出一版，最多 8 秒
    let tries = 0
    const boot = setInterval(() => {
      tries += 1
      const payload = readSnapshot()
      if (payload) {
        clearInterval(boot)
        pushSnapshot(true)
      } else if (tries > 16) {
        clearInterval(boot)
      }
    }, 500)

    ipcMain.handle('compass:snapshot', () => readSnapshot() || { ok: false, pending: true })
    ipcMain.handle('compass:gpu', async () => {
      try {
        const info = await app.getGPUInfo('complete')
        return { status: app.getGPUFeatureStatus(), info }
      } catch (err) { return { error: String(err && err.message) } }
    })
    ipcMain.handle('compass:state', () => ({
      pinned: state.pinned,
      compact: state.compact,
      wide: state.wide,
      width: state.width,
      version: app.getVersion(),
      dataDir: DATA_DIR,
      zoom: state.zoom,
    }))
    ipcMain.handle('compass:set-zoom', (_event, factor) => {
      const z = Math.min(1.2, Math.max(0.85, Math.round((Number(factor) || 1) * 100) / 100))
      state.zoom = z
      saveState()
      if (win && !win.isDestroyed()) {
        try { win.webContents.setZoomFactor(z) } catch (err) { /* 忽略 */ }
        if (state.compact) {
          const area = screen.getDisplayMatching(win.getBounds()).workArea
          const bb = win.getBounds()
          const maxHeight = Math.max(56, area.y + area.height - bb.y)
          win.setBounds({ x: bb.x, y: bb.y, width: bb.width, height: Math.min(compactHeight(), maxHeight) }, false)
        }
      }
      return { zoom: z }
    })
    ipcMain.handle('compass:set-mode', (_event, mode) => {
      if (!win || win.isDestroyed()) return { wide: state.wide, width: state.width }
      const nextWide = mode === 'wide' || mode === true
      if (nextWide && !state.wide) {
        state.narrowWidth = state.width
        state.wide = true
        state.width = Math.min(MAX_WIDTH, Math.max(760, WIDE_WIDTH))
      } else if (!nextWide && state.wide) {
        state.wide = false
        state.width = state.narrowWidth || WIDTH
      }
      const bounds = win.getBounds()
      const area = screen.getDisplayMatching(bounds).workArea
      // 收起成小条时不要因为切宽视图被拉宽
      const targetWidth = state.compact ? (state.narrowWidth || WIDTH) : state.width
      const width = Math.min(targetWidth, Math.max(MIN_WIDTH, area.width - 24))
      state.width = width
      let x = bounds.x
      if (x + width > area.x + area.width) x = Math.max(area.x, area.x + area.width - width)
      state.x = x
      win.setBounds({ x, y: bounds.y, width, height: bounds.height })
      saveState()
      logLife('set-mode=' + (state.wide ? 'wide' : 'narrow') + ' w=' + width)
      return { wide: state.wide, width }
    })
    ipcMain.handle('compass:export', async (_event, payload) => {
      try {
        const name = String((payload && payload.name) || 'export').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)
        const content = String((payload && payload.content) || '')
        const dir = path.join(app.getPath('desktop'), '用量罗盘导出')
        fs.mkdirSync(dir, { recursive: true })
        const file = path.join(dir, name)
        fs.writeFileSync(file, content, 'utf8')
        shell.showItemInFolder(file)
        logLife('export ' + file + ' bytes=' + Buffer.byteLength(content))
        return { ok: true, file }
      } catch (err) {
        logLife('export failed ' + (err && err.message))
        return { ok: false, error: String((err && err.message) || err) }
      }
    })
    ipcMain.handle('compass:set-pinned', (_event, pinned) => {
      state.pinned = !!pinned
      if (win && !win.isDestroyed()) win.setAlwaysOnTop(state.pinned, TOPMOST_LEVEL)
      saveState()
      return { pinned: state.pinned }
    })
    ipcMain.handle('compass:set-compact', (_event, compact) => {
      const next = !!compact
      logLife('set-compact=' + next + ' from=' + (_event && _event.sender ? String(_event.sender.getURL()).slice(0, 60) : '?'))
      if (win && !win.isDestroyed()) {
        const [x, y] = win.getPosition()
        const area = screen.getDisplayMatching(win.getBounds()).workArea
        const maxHeight = Math.max(MIN_HEIGHT, area.y + area.height - y)
        // 收起前先记住展开高度，展开时按屏幕可用高度恢复
        if (next && !state.compact) {
          const current = win.getBounds().height
          if (current > compactHeight() + 40) state.height = Math.min(current, maxHeight)
        }
        const height = next ? compactHeight() : Math.min(Math.max(MIN_HEIGHT, state.height || HEIGHT), maxHeight)
        // 收起时用窄条宽度；展开时回到宽视图或原宽度
        const width = next
          ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, state.narrowWidth || 360))
          : (state.wide ? Math.min(MAX_WIDTH, Math.max(760, WIDE_WIDTH)) : state.width)
        const widthX = x + width > area.x + area.width ? Math.max(area.x, area.x + area.width - width) : x
        if (!next && state.wide) state.width = Math.min(MAX_WIDTH, Math.max(760, WIDE_WIDTH))
        win.setBounds({ x: widthX, y, width, height })
      }
      state.compact = next
      saveState()
      return { compact: state.compact, height: state.height }
    })

    ipcMain.handle('compass:compact-width', (_event, value) => {
      if (!win || win.isDestroyed()) return { width: state.compactWidth || WIDTH }
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const w = Math.min(560, Math.max(240, Math.round(Number(value) || WIDTH)))
      state.compactWidth = w
      if (state.compact) {
        const b = win.getBounds()
        const width = Math.min(w, Math.max(240, area.width - 16))
        const x = Math.min(Math.max(area.x, b.x), area.x + area.width - width)
        win.setBounds({ x, y: b.y, width, height: b.height }, false)
        state.x = x
      }
      saveState()
      return { width: state.compactWidth }
    })

    ipcMain.handle('compass:compact-height', (_event, value) => {
      if (!win || win.isDestroyed()) return { height: compactHeight() }
      const css = Math.min(240, Math.max(56, Math.round(Number(value) || COMPACT_HEIGHT)))
      state.compactHeight = css
      if (state.compact) {
        const area = screen.getDisplayMatching(win.getBounds()).workArea
        const b = win.getBounds()
        const maxHeight = Math.max(56, area.y + area.height - b.y)
        const height = Math.min(compactHeight(), maxHeight)
        win.setBounds({ x: b.x, y: b.y, width: b.width, height }, false)
      }
      saveState()
      return { height: state.compact ? compactHeight() : state.height }
    })

    ipcMain.on('compass:set-height', (_event, value) => {
      if (!win || win.isDestroyed()) return
      const wanted = Math.round(Number(value) || 0)
      if (!Number.isFinite(wanted) || wanted <= 0) return
      const [x, y] = win.getPosition()
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const maxHeight = Math.max(MIN_HEIGHT, area.y + area.height - y)
      const next = Math.min(Math.max(MIN_HEIGHT, wanted), maxHeight)
      state.height = next
      if (Math.abs(next - win.getBounds().height) <= 2) {
        saveState()
        return
      }
      win.setBounds({ x, y, width: state.compact ? (state.narrowWidth || WIDTH) : state.width, height: next })
      saveState()
    })
    // 用户拖右下角手柄改宽度（320–560），跟高度各自独立
    ipcMain.on('compass:set-width', (_event, value) => {
      if (!win || win.isDestroyed()) return
      const wanted = Math.round(Number(value) || 0)
      if (!Number.isFinite(wanted) || wanted <= 0) return
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, wanted))
      state.width = next
      const { x, y, height } = win.getBounds()
      if (Math.abs(next - win.getBounds().width) > 1) win.setBounds({ x, y, width: next, height })
      saveState()
    })
    ipcMain.handle('compass:refresh', () => {
      // 聚合器每 5 秒自己刷新；这里只是立刻把当前快照推给界面
      pushSnapshot(true)
      return { ok: true }
    })
    /* ── 手动补录云端用量（手机端/其他设备） ─────────────── */
    function manualFile () { return path.join(DATA_DIR, 'manual.json') }
    function readManual () {
      try {
        const raw = fs.readFileSync(manualFile(), 'utf8').replace(/^\uFEFF/, '')
        const obj = JSON.parse(raw)
        return obj && typeof obj === 'object' ? obj : {}
      } catch (err) { return {} }
    }
    function writeManual (obj) {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      const file = manualFile()
      const tmp = file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
      fs.renameSync(tmp, file)
    }
    ipcMain.handle('compass:manual-get', () => ({ ok: true, file: manualFile(), data: readManual() }))
    ipcMain.handle('compass:manual-save', (_event, payload) => {
      const tool = String(payload && payload.tool || '').trim()
      if (!/^[a-z0-9_-]{2,32}$/i.test(tool)) return { ok: false, error: '工具名不合法' }
      const credits = Math.max(0, Number(payload && payload.credits) || 0)
      const seconds = Math.max(0, Math.round(Number(payload && payload.seconds) || 0))
      if (!credits && !seconds) return { ok: false, error: '积分和分钟至少填一个' }
      const obj = readManual()
      const prev = obj[tool] && typeof obj[tool] === 'object' ? obj[tool] : {}
      obj[tool] = Object.assign({}, prev, { credits, seconds })
      const note = String(payload && payload.note || '').trim()
      if (note) obj[tool].note = note; else delete obj[tool].note
      writeManual(obj)
      return { ok: true, data: obj }
    })
    ipcMain.handle('compass:manual-remove', (_event, tool) => {
      const obj = readManual()
      if (tool && obj[tool]) { delete obj[tool]; writeManual(obj) }
      return { ok: true, data: obj }
    })

    ipcMain.handle('compass:open-data', () => {
      shell.openPath(DATA_DIR)
      return { ok: true }
    })
    /* ── 用户自己的音乐 / 视频 ───────────────────────────── */
    const MEDIA_DIRS = {
      music: path.join(DATA_DIR, 'music'),
      video: path.join(DATA_DIR, 'videos'),
    }
    const MEDIA_EXT = {
      music: ['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.flac', '.opus'],
      video: ['.mp4', '.webm', '.mov', '.m4v', '.mkv'],
    }
    function mediaDir(kind) { return MEDIA_DIRS[kind] || null }
    function mediaPath(kind, name) {
      const dir = mediaDir(kind)
      if (!dir || !name) return null
      const base = path.basename(String(name))
      const full = path.join(dir, base)
      return full.startsWith(dir + path.sep) ? full : null
    }
    function listMedia(kind) {
      const dir = mediaDir(kind)
      if (!dir) return []
      try {
        fs.mkdirSync(dir, { recursive: true })
        return fs.readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isFile() && MEDIA_EXT[kind].includes(path.extname(d.name).toLowerCase()))
          .map((d) => {
            const st = fs.statSync(path.join(dir, d.name))
            return { name: d.name, size: st.size, mtimeMs: st.mtimeMs }
          })
          .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      } catch (err) { return [] }
    }
    ipcMain.handle('compass:media-list', (_event, kind) => listMedia(kind))
    ipcMain.handle('compass:media-pick', async (_event, kind) => {
      const dir = mediaDir(kind)
      if (!dir) return { ok: false, list: [] }
      fs.mkdirSync(dir, { recursive: true })
      const filters = kind === 'music'
        ? [{ name: '音频', extensions: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'] }]
        : [{ name: '视频', extensions: ['mp4', 'webm', 'mov', 'm4v', 'mkv'] }]
      const res = await dialog.showOpenDialog(win, {
        title: kind === 'music' ? '选择背景音乐（可多选）' : '选择氛围视频（可多选）',
        properties: ['openFile', 'multiSelections'],
        filters,
      })
      const added = []
      for (const src of res.filePaths || []) {
        const ext = path.extname(src).toLowerCase()
        if (!MEDIA_EXT[kind].includes(ext)) continue
        const stem = path.basename(src, ext)
        let dst = path.join(dir, path.basename(src))
        let n = 2
        while (fs.existsSync(dst)) { dst = path.join(dir, stem + '-' + n + ext); n++ }
        try { fs.copyFileSync(src, dst); added.push(path.basename(dst)) } catch (err) { /* 忽略单个失败 */ }
      }
      return { ok: true, added, list: listMedia(kind) }
    })
    ipcMain.handle('compass:media-open', (_event, kind) => {
      const dir = mediaDir(kind)
      if (!dir) return { ok: false }
      fs.mkdirSync(dir, { recursive: true })
      shell.openPath(dir)
      return { ok: true, dir }
    })
    ipcMain.handle('compass:media-buffer', (_event, kind, name) => {
      const file = mediaPath(kind, name)
      if (!file) return { ok: false }
      try {
        const st = fs.statSync(file)
        if (st.size > 160 * 1024 * 1024) return { ok: false, error: '文件超过 160MB' }
        return { ok: true, name: path.basename(file), mtimeMs: st.mtimeMs, data: fs.readFileSync(file) }
      } catch (err) { return { ok: false } }
    })
    ipcMain.handle('compass:quit', () => {
      quitting = true
      app.quit()
    })
  })

  app.on('window-all-closed', () => {
    quitting = true
    app.quit()
  })

  app.on('before-quit', () => {
    quitting = true
    try { globalShortcut.unregisterAll() } catch (err) { /* 忽略 */ }
    if (tray) { try { tray.destroy() } catch (err) { /* 忽略 */ } tray = null }
    if (watcher) clearInterval(watcher)
    stopAggregator()
    saveState()
  })
}
