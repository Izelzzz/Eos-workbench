import { Background, BaseEdge, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useRef } from 'react'
import type { ChatView } from '../api.ts'
import { ArrowLeftIcon, Badge, Button, cn } from '../ui/index.ts'
import { CHANGE_LABEL } from './cards/cards.ts'
import { canvasOf, routePath, type CanvasEdge, type CanvasNode } from './canvas.ts'

type StageNode = Node<{ stage: CanvasNode }, 'stage'>
type RouteEdge = Edge<{ route: NonNullable<CanvasEdge['route']> }, 'route'>

// 连接点只是连线的端点，不给人看（React Flow 自己的样式定了大小，这里只藏起来）
const hidden = 'opacity-0'

/** 画板上的一个阶段：样子和页面上别的卡片一致（我们自己的令牌）。改了的浮起来，删掉的是虚线框、画删除线（底色不透明：从它前一个连到后一个的线不会像穿过它） */
function StageCard({ data }: NodeProps<StageNode>) {
  const s = data.stage
  const changed = s.change !== 'same'
  return (
    <div
      data-stage={s.id}
      className={cn(
        'flex h-17 w-46 flex-col justify-center rounded-box bg-surface px-3.5 font-sans text-base text-ink shadow-card',
        s.change === 'removed' && 'border border-dashed border-line bg-bg shadow-none',
        changed && s.change !== 'removed' && 'shadow-selected',
      )}
    >
      <Handle id="in" isConnectable={false} type="target" position={Position.Left} className={hidden} />
      <Handle id="out" isConnectable={false} type="source" position={Position.Right} className={hidden} />
      <Handle id="above-out" isConnectable={false} type="source" position={Position.Top} className={hidden} />
      <Handle id="above-in" isConnectable={false} type="target" position={Position.Top} className={hidden} />
      <Handle id="below-out" isConnectable={false} type="source" position={Position.Bottom} className={hidden} />
      <Handle id="below-in" isConnectable={false} type="target" position={Position.Bottom} className={hidden} />
      <span className="flex items-center justify-between gap-2">
        <span className={cn('truncate font-medium', !changed && 'font-normal text-ink-2', s.change === 'removed' && 'text-ink-3 line-through')}>{s.id}</span>
        {changed && <Badge>{CHANGE_LABEL[s.change as Exclude<CanvasNode['change'], 'same'>]}</Badge>}
      </span>
      {s.change === 'modified' && s.details.length > 0 && <span className="truncate text-xs text-ink-3">{s.details.join('；')}</span>}
      {s.change !== 'modified' && s.role !== undefined && <span className="truncate text-xs text-ink-3">{s.role}</span>}
    </div>
  )
}
const nodeTypes = { stage: StageCard }

/** 绕着走的线（回头的、跨过删掉的阶段的）：只走节点之间的空隙，路径见 canvas.ts 的 routePath */
function RouteLine({ sourceX, sourceY, targetX, targetY, data, label, markerEnd, style }: EdgeProps<RouteEdge>) {
  const r = routePath(sourceX, sourceY, targetX, targetY, data!.route.side, data!.route.lane)
  return <BaseEdge path={r.path} labelX={r.labelX} labelY={r.labelY} label={label} markerEnd={markerEnd} style={style} />
}
const edgeTypes = { route: RouteLine }

/**
 * 画板：整页看一个工作流提议的整个流程——节点、往下走的连线、不通过时回头的虚线。
 * 用开源的 React Flow（@xyflow/react，MIT）承载拖动、缩放和连线；节点是我们自己的组件，颜色通过它的 CSS 变量接到令牌上（tokens.css 的 .chat-canvas）。
 * 只读：能拖、能缩放，不能改流程
 */
export default function FlowCanvas({ v, onBack }: { v: ChatView['proposals'][number]; onBack: () => void }) {
  // 手机上每行 2 个：4 个一行缩到屏幕宽度时字看不清
  const wide = window.matchMedia('(min-width: 768px)').matches
  const { nodes: list, edges: lines } = canvasOf(v.graph!, v.stages, wide ? 4 : 2)
  const nodes: StageNode[] = list.map(s => ({
    id: s.id,
    type: 'stage',
    position: { x: s.x, y: s.y },
    data: { stage: s },
  }))
  const edges: Edge[] = lines.map(e => ({
    id: e.id,
    source: e.from,
    target: e.to,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    ...(e.route === undefined ? { type: 'smoothstep' } : { type: 'route', data: { route: e.route } }),
    // 箭头：回头的线从上面出、从上面进，没有箭头看不出往哪边回
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--ink-3)', width: 16, height: 16 },
    ...(e.back ? { className: 'back', style: { strokeDasharray: '4 4' } } : {}),
    ...(e.label === undefined ? {} : { label: e.label }),
  }))
  const changed = v.stages?.changed
  // 打开时焦点放到「回到对话」：打开它的按钮已经藏起来了
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => back.current?.focus(), [])
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col md:h-screen">
      <header className="flex flex-none flex-wrap items-center justify-between gap-2 px-4 py-3">
        <Button ref={back} variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon />
          回到对话
        </Button>
        <span className="text-sm text-ink-3">
          {v.proposal.name} · {v.stages?.total ?? v.graph!.nodes.length} 个阶段
          {changed === undefined || v.proposal.baseVersion === undefined ? '' : `，改了 ${changed} 个`}
        </span>
      </header>
      {/* React Flow 要父元素有确定的高度：手机上外层没有固定高度，所以画布绝对定位、铺满这一块 */}
      <section aria-label={`${v.proposal.name} 的流程图`} className="chat-canvas relative min-h-120 flex-1 border-t border-line">
        <div className="absolute inset-0">
          <ReactFlow
            defaultNodes={nodes}
            defaultEdges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            // 留出节点四周空隙里的线（回头的线在上方和左边，跨过删掉的阶段的线在下方和右边）：只按节点算会把这些线裁掉。手机上整张图缩小了，留得少一些
            fitViewOptions={{ padding: wide ? { top: '96px', bottom: '96px', left: '80px', right: '80px' } : { top: '80px', bottom: '80px', left: '72px', right: '72px' }, maxZoom: 1 }}
            minZoom={0.3}
            nodesConnectable={false}
            elementsSelectable={false}
          >
            <Background color="var(--line)" gap={24} size={1.5} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </section>
    </div>
  )
}
