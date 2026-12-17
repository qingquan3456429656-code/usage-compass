'use strict'

// 自动发现：扫这台电脑上装了哪些 AI 工具、用量数据可能放在哪。
// 目的：以后你新装一个 AI 工具，不用回来改代码——它会被扫出来列在"数据源"里；
// 如果它的用量格式能被通用嗅探器认出来，还会自动计入统计。

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { CATALOG, resolveDir } = require('./ai-catalog')

const HOME = process.env.USERPROFILE || os.homedir()
const APPDATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming')
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local')
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh')

function p(...parts) { return path.join(...parts) }

// 已知工具的"指纹"：只要有任意一个路径存在，就算这台机器上装了它。
// parser 有值的，aggregator 会用对应的专用解析器读；没有的只能显示"已安装、本地无用量"。
const KNOWN = [
  { id: 'dsh', label: 'DeepSeek Harness', parser: 'dsh', paths: [p(DSH_HOME, 'storages', 'cost-meter', 'ledger.json'), p(DSH_HOME, 'sessions')] },
  { id: 'opencode', label: 'OpenCode', parser: 'opencode', paths: [p(HOME, '.local', 'share', 'opencode', 'opencode.db'), p(LOCAL, 'opencode')] },
  { id: 'codex', label: 'Codex CLI', parser: 'codex', paths: [p(HOME, '.codex', 'sessions'), p(APPDATA, 'Codex')] },
  { id: 'qoder', label: 'Qoder', parser: 'qoder', paths: [p(HOME, '.qoder-cn', 'logs', 'sessions'), p(APPDATA, 'Qoder'), p(APPDATA, 'com.qodercn.app.stable')] },
  { id: 'workbuddy', label: 'WorkBuddy', parser: 'workbuddy', paths: [p(HOME, '.workbuddy', 'app'), p(HOME, '.workbuddy', 'spaces')] },
  { id: 'trae', label: 'Trae CN', parser: 'trae', paths: [p(APPDATA, 'Trae CN', 'User', 'globalStorage', 'state.vscdb'), p(HOME, '.trae-cn')] },
  { id: 'claude-code', label: 'Claude Code', parser: 'claude-code', paths: [p(HOME, '.claude', 'projects'), p(HOME, '.claude.json')] },
  { id: 'claude-desktop', label: 'Claude 桌面版', parser: 'claude-desktop', paths: [p(LOCAL, 'Claude'), p(LOCAL, 'Claude-Data')] },
  { id: 'gemini-cli', label: 'Gemini CLI', parser: 'gemini-cli', paths: [p(HOME, '.gemini', 'tmp'), p(HOME, '.gemini', 'settings.json')] },
  { id: 'gemini-app', label: 'Gemini 桌面版', parser: 'gemini-app', paths: [p(APPDATA, 'gemini')] },
  { id: 'qwen-code', label: 'Qwen Code', parser: 'qwen-code', paths: [p(HOME, '.qwen', 'tmp'), p(HOME, '.qwen')] },
  { id: 'iflow', label: 'iFlow CLI', parser: 'iflow', paths: [p(HOME, '.iflow')] },
  { id: 'copilot-cli', label: 'GitHub Copilot CLI', parser: 'copilot-cli', paths: [p(HOME, '.copilot', 'session-state'), p(HOME, '.copilot', 'logs')] },
  { id: 'codebuddy', label: 'CodeBuddy', parser: 'codebuddy', paths: [p(HOME, '.codebuddy'), p(LOCAL, 'CodeBuddyExtension')] },
  { id: 'cursor', label: 'Cursor', parser: 'cursor', paths: [p(APPDATA, 'Cursor'), p(HOME, '.cursor')] },
  { id: 'windsurf', label: 'Windsurf', parser: 'windsurf', paths: [p(APPDATA, 'Windsurf')] },
  { id: 'cline', label: 'Cline (VS Code)', parser: 'cline', paths: [p(APPDATA, 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev')] },
  { id: 'roo', label: 'Roo Code (VS Code)', parser: 'roo', paths: [p(APPDATA, 'Code', 'User', 'globalStorage', 'rooveterinaryinc.roo-cline')] },
  { id: 'kilo', label: 'Kilo Code (VS Code)', parser: 'kilo', paths: [p(APPDATA, 'Code', 'User', 'globalStorage', 'kilocode.kilo-code')] },
  { id: 'continue', label: 'Continue', parser: 'continue', paths: [p(HOME, '.continue')] },
  { id: 'aider', label: 'Aider', parser: 'aider', paths: [p(HOME, '.aider.chat.history.md')] },
  { id: 'cherry', label: 'Cherry Studio', parser: 'cherry', paths: [p(APPDATA, 'CherryStudio')] },
  { id: 'chatbox', label: 'ChatBox', parser: 'chatbox', paths: [p(APPDATA, 'chatbox'), p(APPDATA, 'xyz.chatboxapp.app')] },
  { id: 'lmstudio', label: 'LM Studio', parser: 'lmstudio', paths: [p(HOME, '.lmstudio'), p(APPDATA, 'LM Studio')] },
  { id: 'ollama', label: 'Ollama', parser: 'ollama', paths: [p(HOME, '.ollama')] },
  { id: 'jan', label: 'Jan', parser: 'jan', paths: [p(APPDATA, 'Jan')] },
  { id: 'msty', label: 'Msty', parser: 'msty', paths: [p(APPDATA, 'Msty')] },
  { id: 'anythingllm', label: 'AnythingLLM', parser: 'anythingllm', paths: [p(APPDATA, 'anythingllm-desktop'), p(HOME, '.anythingllm')] },
  { id: 'zed', label: 'Zed', parser: 'zed', paths: [p(LOCAL, 'Zed'), p(HOME, '.zed')] },
  { id: 'warp', label: 'Warp', parser: 'warp', paths: [p(APPDATA, 'warp')] },
  { id: 'opencode-desktop', label: 'OpenCode 桌面版', parser: 'opencode-desktop', paths: [p(APPDATA, 'ai.opencode.desktop')] },
  { id: 'antigravity', label: 'Antigravity', parser: 'antigravity', paths: [p(HOME, '.gemini', 'antigravity', 'conversations'), p(HOME, '.gemini', 'antigravity-cli', 'conversations'), p(APPDATA, 'Antigravity'), p(LOCAL, 'antigravity')] },
  { id: 'command-code', label: 'Command Code', parser: 'command-code', paths: [p(HOME, '.commandcode', 'projects')] },
]

// 名录里的工具：只用来“认脸”，有没有用量由后面的嗅探器判断。
const KNOWN_IDS = new Set(KNOWN.map(e => e.id))
const KNOWN_LABELS = new Set(KNOWN.map(e => e.label.toLowerCase()))
const CATALOG_NAMES = CATALOG.map(c => [c.id.replace(/[-_]/g, ''), c.label.toLowerCase(), c.label.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')]).flat().filter(x => x && x.length >= 4)
const CATALOG_KNOWN = CATALOG
  .filter(c => !KNOWN_IDS.has(c.id) && !KNOWN_LABELS.has(c.label.toLowerCase()))
  .map(c => ({ id: c.id, label: c.label, kind: c.kind, paths: c.dirs.map(resolveDir).filter(Boolean) }))


// 这些名字看起来像 AI 工具，但可能不在 KNOWN 里——扫出来给你看
const AI_NAME = /(^|[^a-z])(ai|llm|gpt|chatgpt|claude|gemini|qwen|kimi|moonshot|glm|deepseek|openai|anthropic|copilot|cursor|windsurf|trae|qoder|codebuddy|workbuddy|ollama|lmstudio|cherrystudio|chatbox|jan|msty|cline|roo|kilo|continue|aider|comfy|sillytavern|agent|marscode|lingma|tongyi|doubao|hunyuan|minimax|mistral|perplexity|grok|kagi|poe|monica|sider)([^a-z]|$)/i

// 已知工具的"名字片段"：未知目录里出现这些词，就当它是那个工具的另一份安装/配置
const TOKENS = ['deepseekharness', 'dsh', 'opencode', 'codex', 'qoder', 'workbuddy', 'trae', 'claude',
  'gemini', 'qwen', 'iflow', 'copilot', 'codebuddy', 'cursor', 'windsurf', 'cline', 'roocode',
  'kilocode', 'continue', 'aider', 'cherrystudio', 'chatbox', 'lmstudio', 'ollama', 'anythingllm',
  'zed', 'warp', 'jan', 'msty']

function exists(pth) {
  try { fs.statSync(pth); return true } catch { return false }
}

function dirNames(root) {
  try { return fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) } catch { return [] }
}

function knownTool(entry) {
  const hits = entry.paths.filter(exists)
  if (!hits.length) return null
  return { id: entry.id, label: entry.label, parser: entry.parser, paths: hits, kind: 'known' }
}

// 未知工具：在常见根目录下按名字找，排除已知 id/名称
function findUnknown(tools) {
  const knownPaths = new Set()
  const knownNames = new Set()
  for (const t of tools) {
    for (const q of t.paths) knownPaths.add(path.resolve(q).toLowerCase())
    knownNames.add(t.label.toLowerCase()); knownNames.add(t.id.toLowerCase())
  }
  const seen = new Set()
  const seenName = new Set()
  const out = []
  const roots = [
    { dir: HOME, depth: 1 },
    { dir: APPDATA, depth: 1 },
    { dir: LOCAL, depth: 1 },
    { dir: p(LOCAL, 'Programs'), depth: 1 },
  ]
  for (const { dir } of roots) {
    for (const name of dirNames(dir)) {
      if (!AI_NAME.test(name)) continue
      if (/updater|bak-|key-fallback|-3p$|^@/i.test(name)) continue
      const norm = name.toLowerCase().replace(/^[.\-_]+/, '').replace(/[\s._\-]+/g, '')
      if (knownNames.has(name.toLowerCase())) continue
      if (TOKENS.some(t => norm.includes(t))) continue   // 属于已知工具的另一份目录
      if (CATALOG_NAMES.some(t => norm.includes(t))) continue   // 名录里叫得出名字的
      const full = p(dir, name)
      const key = full.toLowerCase()
      if (seen.has(key)) continue
      let inside = false
      for (const kp of knownPaths) { if (key === kp || key.startsWith(kp + '\\') || kp.startsWith(key + '\\')) { inside = true; break } }
      if (inside) continue
      if (seenName.has(name.toLowerCase())) continue
      seen.add(key); seenName.add(name.toLowerCase())
      out.push({ name, path: full, kind: 'auto' })
    }
  }
  return out.slice(0, 40)
}

function discover() {
  const tools = []
  const claimed = new Set()
  for (const entry of KNOWN) {
    const t = knownTool(entry)
    if (t) { tools.push(t); for (const q of t.paths) claimed.add(path.resolve(q).toLowerCase()) }
  }
  for (const entry of CATALOG_KNOWN) {
    const paths = entry.paths.filter(q => !claimed.has(path.resolve(q).toLowerCase()))
    if (!paths.length) continue
    const t = knownTool({ ...entry, paths })
    if (t) { tools.push(t); for (const q of t.paths) claimed.add(path.resolve(q).toLowerCase()) }
  }
  const unknown = findUnknown(tools)
  return {
    scannedAt: Date.now(),
    home: HOME,
    dshHome: DSH_HOME,
    tools,
    unknown,
    knownCount: tools.length,
  }
}

module.exports = { discover, exists, HOME, APPDATA, LOCAL, DSH_HOME }
