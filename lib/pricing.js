'use strict'

// API 标价（美元 / 1M tokens）。来源是各家公开价目表的常见档位，
// 用途只有一个：把"调用了多少 token"换算成"如果按 API 调用要花多少钱"。
// 不是账单金额——订阅制、免费额度、渠道折扣都不在里面。
const CNY_PER_USD = 7.2

const RULES = [
  // OpenAI
  { match: /^gpt-6/i, name: 'GPT-6', input: 1.25, cacheRead: 0.125, output: 10, cacheWrite: 1.25 },
  { match: /^gpt-5(?!-mini|\.1-codex-mini)/i, name: 'GPT-5', input: 1.25, cacheRead: 0.125, output: 10, cacheWrite: 1.25 },
  { match: /^gpt-5-mini|^gpt-4\.1-mini|^gpt-4o-mini/i, name: 'GPT-mini', input: 0.25, cacheRead: 0.025, output: 2, cacheWrite: 0.25 },
  { match: /^gpt-4\.1(?!-mini)/i, name: 'GPT-4.1', input: 2, cacheRead: 0.5, output: 8, cacheWrite: 2 },
  { match: /^o3/i, name: 'o3', input: 2, cacheRead: 0.5, output: 8, cacheWrite: 2 },
  { match: /^o4-mini/i, name: 'o4-mini', input: 1.1, cacheRead: 0.275, output: 4.4, cacheWrite: 1.1 },
  { match: /codex-auto-review/i, name: 'codex-auto-review', input: 1.25, cacheRead: 0.125, output: 10, cacheWrite: 1.25 },
  // Anthropic
  { match: /claude.*opus/i, name: 'Claude Opus', input: 15, cacheRead: 1.5, output: 75, cacheWrite: 18.75 },
  { match: /claude.*sonnet/i, name: 'Claude Sonnet', input: 3, cacheRead: 0.3, output: 15, cacheWrite: 3.75 },
  { match: /claude.*haiku/i, name: 'Claude Haiku', input: 0.8, cacheRead: 0.08, output: 4, cacheWrite: 1 },
  // Google
  { match: /gemini.*pro/i, name: 'Gemini Pro', input: 1.25, cacheRead: 0.31, output: 10, cacheWrite: 1.25 },
  { match: /gemini.*flash/i, name: 'Gemini Flash', input: 0.3, cacheRead: 0.075, output: 2.5, cacheWrite: 0.3 },
  // DeepSeek
  { match: /deepseek/i, name: 'DeepSeek', input: 0.28, cacheRead: 0.028, output: 0.42, cacheWrite: 0.28 },
  // 国内常见
  { match: /qwen|tongyi/i, name: 'Qwen', input: 0.3, cacheRead: 0.03, output: 1.2, cacheWrite: 0.3 },
  { match: /kimi|moonshot/i, name: 'Kimi', input: 0.6, cacheRead: 0.15, output: 2.5, cacheWrite: 0.6 },
  { match: /glm/i, name: 'GLM', input: 0.6, cacheRead: 0.11, output: 2.2, cacheWrite: 0.6 },
  { match: /mimo/i, name: 'MiMo', input: 0.2, cacheRead: 0.02, output: 0.6, cacheWrite: 0.2 },
  { match: /doubao|seed|volc/i, name: '豆包', input: 0.15, cacheRead: 0.015, output: 0.6, cacheWrite: 0.15 },
]

// 完全不认识的模型：给一个中性价位（约等于中档模型），并在 UI 上标 ≈
const FALLBACK = { name: '未收录模型', input: 1, cacheRead: 0.1, output: 3, cacheWrite: 1, fallback: true }

function priceFor(model) {
  const id = String(model || '').trim()
  if (!id) return { ...FALLBACK, model: id }
  for (const r of RULES) {
    if (r.match.test(id)) {
      return { model: id, name: r.name, input: r.input, cacheRead: r.cacheRead, output: r.output, cacheWrite: r.cacheWrite, fallback: false }
    }
  }
  return { ...FALLBACK, model: id }
}

// tokens: {input, output, cacheRead, cacheWrite, reasoning}
// 计费口径：reasoning 按输出价计（多数家如此），output 里若已含 reasoning 由调用方自己保证不重复。
function costUsd(tokens, model) {
  const p = priceFor(model)
  const t = tokens || {}
  const out = (num(t.output) + num(t.reasoning)) * p.output
  const usd = (num(t.input) * p.input + out + num(t.cacheRead) * p.cacheRead + num(t.cacheWrite) * p.cacheWrite) / 1e6
  return { usd, cny: usd * CNY_PER_USD, price: p }
}

function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }

module.exports = { priceFor, costUsd, CNY_PER_USD, FALLBACK }
