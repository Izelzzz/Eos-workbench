// 画板的纯逻辑：节点放在哪、连线怎么连。页面和测试共用。
import type { FlowGraph, WorkflowChanges } from '../api.ts'
import { telling } from './cards/cards.ts'

/** 节点的大小和间距（像素）：每行 perRow 个（宽屏 4 个，手机 2 个），从左到右、从上到下。打开之后可以拖 */
export const NODE = { w: 184, h: 68, gapX: 72, gapY: 92 }
export const positionOf = (i: number, perRow = 4) => ({
  x: (i % perRow) * (NODE.w + NODE.gapX),
  y: Math.floor(i / perRow) * (NODE.h + NODE.gapY),
})

export type CanvasNode = {
  id: string
  kind: string
  role?: string
  change: 'same' | 'added' | 'removed' | 'modified'
  details: string[]
  x: number
  y: number
}
export type CanvasEdge = {
  id: string
  from: string
  to: string
  back: boolean
  label?: string
  sourceHandle: 'out' | 'above-out' | 'below-out'
  targetHandle: 'in' | 'above-in' | 'below-in'
  /** 绕着走的线：回头的线走节点上方的空隙（top），跨过删掉的阶段往下走的线走下方的空隙（bottom）；lane 是第几条道（错开，前 4 条不重叠） */
  route?: { side: 'top' | 'bottom'; lane: number }
}

/**
 * 画板上的节点和连线：节点按改动清单的顺序（包括删掉的阶段，画成删除线），没有改动清单时按流程图；
 * 连线来自新版本的流程图。往下走、并且挨着的两个阶段连左右；回头的线和跨过（删掉的）阶段的线只走节点之间的空隙（见 routePath），
 * 不从别的节点后面穿过，同一处的几条线各走一条道
 */
export const canvasOf = (graph: FlowGraph, stages: WorkflowChanges | undefined, perRow = 4): { nodes: CanvasNode[]; edges: CanvasEdge[] } => {
  const info = new Map(graph.nodes.map(n => [n.id, n]))
  const list = stages?.stages ?? graph.nodes.map(n => ({ id: n.id, kind: n.kind, change: 'same' as const, details: [] }))
  const nodes = list.map((s, i) => {
    const role = info.get(s.id)?.role
    return { id: s.id, kind: s.kind, ...(role === undefined ? {} : { role }), change: s.change, details: telling(s.details), ...positionOf(i, perRow) }
  })
  const index = new Map(nodes.map((n, i) => [n.id, i]))
  // 绕着走的线按出现的顺序各占一条道（上方、下方分开数）：不同行之间的线也会横穿目标那一行的空隙，所以整张图一起数
  const lanes = { top: 0, bottom: 0 }
  const lane = (side: 'top' | 'bottom') => lanes[side]++
  const edges = graph.edges.flatMap((e, k): CanvasEdge[] => {
    const from = index.get(e.from)
    const to = index.get(e.to)
    if (from === undefined || to === undefined) return []
    const base = { id: `e${k}`, from: e.from, to: e.to, ...(e.label === undefined ? {} : { label: e.label }) }
    if (e.kind === 'next' && to === from + 1) return [{ ...base, back: false, sourceHandle: 'out', targetHandle: 'in' }]
    if (e.kind === 'next') return [{ ...base, back: false, sourceHandle: 'below-out', targetHandle: 'below-in', route: { side: 'bottom', lane: lane('bottom') } }]
    return [{ ...base, back: true, sourceHandle: 'above-out', targetHandle: 'above-in', route: { side: 'top', lane: lane('top') } }]
  })
  return { nodes, edges }
}

// 空隙里的道离节点多远（像素）。行间空隙的正中间留给换行的连线，不放道
const ROW_LANES = [12, 28, 64, 80]
const COL_LANES = [36, 46, 56, 66]

/**
 * 绕着走的线的路径（SVG）：从源节点的上边（或下边）出去，进到这一行上方（下方）的空隙；
 * 同一行就横着走到目标上方，再下去；不在同一行时，先在源节点左边（下方的线在右边）的列间空隙里竖着走到目标那一行，再横过去。
 * 空隙里没有节点，所以线不从别的节点后面穿过。返回路径和标签的位置（最后一段横线的中间）
 */
export const routePath = (sx: number, sy: number, tx: number, ty: number, side: 'top' | 'bottom', lane: number) => {
  const dir = side === 'top' ? -1 : 1
  const off = ROW_LANES[lane % ROW_LANES.length]!
  const fromLane = sy + dir * off
  const toLane = ty + dir * off
  if (Math.abs(sy - ty) < 1) return { path: `M ${sx} ${sy} V ${fromLane} H ${tx} V ${ty}`, labelX: (sx + tx) / 2, labelY: fromLane }
  const gutter = sx + (side === 'top' ? -1 : 1) * (NODE.w / 2 + COL_LANES[lane % COL_LANES.length]!)
  return { path: `M ${sx} ${sy} V ${fromLane} H ${gutter} V ${toLane} H ${tx} V ${ty}`, labelX: (gutter + tx) / 2, labelY: toLane }
}
