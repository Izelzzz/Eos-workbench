// 画板的纯逻辑：节点放在哪、连线怎么连。页面和测试共用。
import type { FlowGraph, WorkflowChanges } from '../api.ts'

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
  sourceHandle: 'out' | 'back-out'
  targetHandle: 'in' | 'back-in-top' | 'back-in-bottom'
}

/**
 * 画板上的节点和连线：节点按改动清单的顺序（包括删掉的阶段，画成删除线），没有改动清单时按流程图；
 * 连线来自新版本的流程图：往下走的连左右，回头的从上面出去，落到目标的上边（目标在正上方时落到下边，免得线穿过节点）
 */
export const canvasOf = (graph: FlowGraph, stages: WorkflowChanges | undefined, perRow = 4): { nodes: CanvasNode[]; edges: CanvasEdge[] } => {
  const info = new Map(graph.nodes.map(n => [n.id, n]))
  const list =
    stages?.stages ??
    graph.nodes.map(n => ({
      id: n.id,
      kind: n.kind,
      change: 'same' as const,
      details: [],
    }))
  const nodes = list.map((s, i) => {
    const role = info.get(s.id)?.role
    return {
      id: s.id,
      kind: s.kind,
      ...(role === undefined ? {} : { role }),
      change: s.change,
      details: s.details,
      ...positionOf(i, perRow),
    }
  })
  const at = new Map(nodes.map(n => [n.id, n]))
  const edges = graph.edges.flatMap((e, i): CanvasEdge[] => {
    const from = at.get(e.from)
    const to = at.get(e.to)
    if (from === undefined || to === undefined) return []
    if (e.kind === 'next')
      return [
        {
          id: `e${i}`,
          from: e.from,
          to: e.to,
          back: false,
          sourceHandle: 'out',
          targetHandle: 'in',
        },
      ]
    const above = from.x === to.x && to.y < from.y
    return [
      {
        id: `e${i}`,
        from: e.from,
        to: e.to,
        back: true,
        ...(e.label === undefined ? {} : { label: e.label }),
        sourceHandle: 'back-out',
        targetHandle: above ? 'back-in-bottom' : 'back-in-top',
      },
    ]
  })
  return { nodes, edges }
}
