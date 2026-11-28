'use strict'

// 积分型 AI 工具的套餐折算。
// 这些工具（WorkBuddy / CodeBuddy …）扣的是"积分"，不是 API 用量；
// 这里按官方套餐价把积分折算成人民币，只作为参考，不代表真实账单。
// 用户可以在 <data>/plans.json 里覆盖，例如：
//   { "workbuddy": { "plan": "标准版", "cny": 99, "credits": 2000 } }
const fs = require('node:fs')
const path = require('node:path')

// 2026-11 官网价（WorkBuddy / CodeBuddy 同一账号积分共享）
const PLANS = {
  workbuddy: {
    label: 'WorkBuddy',
    plan: '标准版',
    cny: 99,
    credits: 2000,
    note: 'WorkBuddy 标准版 ¥99/月含 2,000 积分（活动加量档另算）',
  },
  codebuddy: {
    label: 'CodeBuddy',
    plan: '标准版',
    cny: 99,
    credits: 2000,
    note: 'CodeBuddy 标准版 ¥99/月含 2,000 积分（与 WorkBuddy 共享）',
  },
}

function load(dataDir) {
  const file = path.join(dataDir || '', 'plans.json')
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return raw && typeof raw === 'object' ? raw : {}
  } catch (err) {
    return {}
  }
}

function planFor(tool, dataDir) {
  const custom = load(dataDir)[tool]
  const base = custom || PLANS[tool]
  if (!base) return null
  const cny = Number(base.cny)
  const credits = Number(base.credits)
  if (!(cny > 0) || !(credits > 0)) return null
  return {
    tool,
    label: base.label || tool,
    plan: base.plan || '',
    cny,
    credits,
    rate: Number(base.rate) > 0 ? Number(base.rate) : cny / credits,
    note: base.note || '',
  }
}

function costOf(tool, credits, dataDir) {
  const plan = planFor(tool, dataDir)
  const used = Number(credits) || 0
  if (!plan || used <= 0) return { cny: 0, plan, credits: used }
  return { cny: used * plan.rate, plan, credits: used }
}

function summary(dataDir) {
  const out = []
  for (const tool of Object.keys(PLANS)) {
    const plan = planFor(tool, dataDir)
    if (plan) out.push({ tool, label: plan.label, plan: plan.plan, cny: plan.cny, credits: plan.credits, rate: Math.round(plan.rate * 10000) / 10000, note: plan.note })
  }
  return out
}

module.exports = { PLANS, planFor, costOf, summary, load }
