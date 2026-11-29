// 「等你处理」卡片列的纯逻辑。单测在 tests/web-workbench-deck.test.ts。
import type { WorkbenchItem } from '../api.ts'

/** 一件事的标识：同一件事在每次刷新里不变 */
export const keyOf = (i: WorkbenchItem) => (i.kind === 'proposal' ? `proposal-${i.id}` : `${i.kind}-${i.taskId}-${i.kind === 'question' ? i.question.id : `${i.node}-${i.round}`}`)

export const KIND_LABEL: Record<WorkbenchItem['kind'], string> = { question: '提问', gate: '验收', proposal: '提案' }

/** 卡片上和下拉里显示的标题 */
export const titleOf = (i: WorkbenchItem) => (i.kind === 'proposal' ? `${i.target.name}：${i.rationale.split('\n')[0]}` : i.title || i.taskId)

/** 当前是第几张：卡片列滚动后，顶边离列顶最近的那张（卡片会对齐到顶，用户自己滚动时也落在某一张上） */
export const currentIndex = (tops: number[], scrollTop: number): number => {
  let best = 0
  for (let i = 1; i < tops.length; i++) if (Math.abs(tops[i]! - scrollTop) < Math.abs(tops[best]! - scrollTop)) best = i
  return best
}
