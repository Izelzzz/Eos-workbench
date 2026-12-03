// 一组提问分步回答的纯逻辑：每个问题一步，最后一步是汇总。工作台的提问卡片和任务页共用。
import type { Step } from '../ui/index.ts'

/** 汇总那一步的 key */
export const SUMMARY = 'summary'

/** 一步的名字：问题的标题，没有标题时是「问题 N」 */
export const stepLabel = (part: { header?: string }, i: number) => (part.header !== undefined && part.header.trim() !== '' ? part.header : `问题 ${i + 1}`)

/**
 * 步骤条：每个问题一步，再加汇总。at 是当前那一步（等于问题数时是汇总）。
 * 回答过的（不是当前那步）打勾；没回答的是待办，不管在当前那步前面还是后面
 */
export const stepsOf = (parts: { header?: string }[], replies: string[], at: number): Step[] => [
  ...parts.map((p, i): Step => ({ key: String(i), label: stepLabel(p, i), state: i === at ? 'current' : replies[i] !== '' ? 'done' : 'todo' })),
  { key: SUMMARY, label: '汇总', state: at === parts.length ? 'current' : 'todo' },
]

/** 点步骤条上的某一步：跳到第几步 */
export const stepIndex = (key: string, count: number) => (key === SUMMARY ? count : Number(key))

/** 主按钮：问题那几步是「继续」，最后一个问题是「看汇总」，汇总上是提交 */
export const primaryLabel = (at: number, count: number) => (at < count - 1 ? '继续' : at === count - 1 ? '看汇总' : '回答')
