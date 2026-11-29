// 右栏任务详情里的纯逻辑：过程列表、阶段条的状态。单测在 tests/web-workbench-pane.test.ts。
import type { Span, TaskDetail } from '../api.ts'
import type { Stage } from '../ui/index.ts'

export const FEED_KIND: Partial<Record<Span['kind'], string>> = { call: '调用', check: '检查', question: '提问', answer: '回答', note: '说明' }

/** 还在进行：看状态，不看有没有结束时间（重启时中断的调用、失败任务里的调用也没有结束时间） */
export const isActive = (s: Span) => s.status === 'running' || s.status === 'waiting'

/** 过程：调用、检查、提问、回答、说明。还在进行的在最上面，其余新的在上（模型和工具的明细在完整页面里看） */
export const feedOf = (root: Span): Span[] => {
  const out: Span[] = []
  const walk = (s: Span) => {
    if (FEED_KIND[s.kind] !== undefined) out.push(s)
    s.children.forEach(walk)
  }
  walk(root)
  return out.sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.start - a.start)
}

/** 一段文字的开头：过程里只看个大概，全文在完整页面里 */
export const excerpt = (text: string | undefined, max = 280) => {
  const t = (text ?? '').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

/**
 * 阶段条：每个工作流节点一段。done 是走完的节点数（和进行中的任务那一行的进度一致）。
 * 任务完成时全部走过；没完成时第 done 个是正在走（或停下）的那一段。
 */
export const stagesOf = (nodes: string[], done: number, status: TaskDetail['status']): Stage[] =>
  nodes.map((key, i) => ({ key, label: key, state: status === 'done' || i < done ? 'done' : i === done ? 'current' : 'todo' }))
