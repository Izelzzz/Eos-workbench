import { Background, BaseEdge, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useSyncExternalStore } from 'react'
import type { FlowGraph } from '../api.ts'
import { canvasOf, NODE, routePath, type CanvasEdge } from '../chats/canvas.ts'
import { AccentDot, CheckIcon, cn, XIcon } from '../ui/index.ts'
import type { StageView } from './model.ts'

type StageNode = Node<{ stage: StageView; current: boolean; onPick: (id: string) => void }, 'stage'>
type RouteEdge = Edge<{ route: NonNullable<CanvasEdge['route']> }, 'route'>

// 连接点只是连线的端点，不给人看
const hidden = 'opacity-0'

/** 一个阶段：名字和一句状态。选中的浮得更高；还没走到的没有底色和阴影。整张卡片是一个按钮，键盘也能选 */
function StageCard({ data }: NodeProps<StageNode>) {
  const s = data.stage
  return (
    <button
      type="button"
      data-stage={s.id}
      aria-pressed={data.current}
      onClick={e => {
        // 鼠标点击由画布的 onNodeClick 处理；这里只处理键盘（回车、空格）触发的点击
        if (e.detail === 0) data.onPick(s.id)
      }}
      className={cn(
        'nodrag flex h-17 w-46 cursor-pointer flex-col justify-center gap-0.5 rounded-box border-0 bg-surface px-3.5 text-left font-sans text-base text-ink shadow-card',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid',
        s.state === 'todo' && 'border border-dashed border-line bg-bg shadow-none',
        data.current && 'shadow-selected',
      )}
    >
      <Handle id="in" isConnectable={false} type="target" position={Position.Left} className={hidden} />
      <Handle id="out" isConnectable={false} type="source" position={Position.Right} className={hidden} />
      <Handle id="above-out" isConnectable={false} type="source" position={Position.Top} className={hidden} />
      <Handle id="above-in" isConnectable={false} type="target" position={Position.Top} className={hidden} />
      <Handle id="below-out" isConnectable={false} type="source" position={Position.Bottom} className={hidden} />
      <Handle id="below-in" isConnectable={false} type="target" position={Position.Bottom} className={hidden} />
      <span className={cn('flex min-w-0 items-center gap-1.5 font-medium', s.state === 'todo' && 'font-normal text-ink-2')}>
        {s.state === 'passed' && <CheckIcon width={13} height={13} aria-hidden="true" className="flex-none text-ink-3" />}
        {s.state === 'failed' && <XIcon width={13} height={13} aria-hidden="true" className="flex-none text-destructive" />}
        {s.state === 'waiting' && <AccentDot />}
        <span className="truncate">{s.id}</span>
      </span>
      {(s.note !== '' || s.role !== undefined) && (
        <span className={cn('truncate text-xs text-ink-3', s.state === 'waiting' && 'text-accent', s.state === 'failed' && 'text-destructive')}>{s.note || s.role}</span>
      )}
    </button>
  )
}
const nodeTypes = { stage: StageCard }

// 宽屏一行 4 个，手机一行 2 个（4 个以上一行缩到屏幕宽度时字看不清）；转屏、拉宽窗口时跟着换
const WIDE = '(min-width: 768px)'
const useWide = () =>
  useSyncExternalStore(
    on => {
      const m = window.matchMedia(WIDE)
      m.addEventListener('change', on)
      return () => m.removeEventListener('change', on)
    },
    () => window.matchMedia(WIDE).matches,
  )

/** 回头的线：只走节点之间的空隙（和对话页的画板一样，见 canvas.ts 的 routePath） */
function RouteLine({ sourceX, sourceY, targetX, targetY, data, label, markerEnd, style }: EdgeProps<RouteEdge>) {
  const r = routePath(sourceX, sourceY, targetX, targetY, data!.route.side, data!.route.lane)
  return <BaseEdge path={r.path} labelX={r.labelX} labelY={r.labelY} label={label} markerEnd={markerEnd} style={style} />
}
const edgeTypes = { route: RouteLine }

/**
 * 阶段画板（React Flow，只读）：按工作流的顺序排，往下走的实线，不通过时回头的虚线。
 * 点一个阶段选中它，下面的过程、产出跟着换。能拖动、缩放，不能改流程
 */
export default function StageFlow({ graph, stages, current, onPick }: { graph: FlowGraph; stages: StageView[]; current: string | undefined; onPick: (id: string) => void }) {
  const wide = useWide()
  const { nodes: list, edges: lines } = canvasOf(graph, undefined, wide ? 4 : 2)
  const byId = new Map(stages.map(s => [s.id, s]))
  const nodes: StageNode[] = list.map(n => ({
    id: n.id,
    type: 'stage',
    position: { x: n.x, y: n.y },
    data: { stage: byId.get(n.id) ?? { id: n.id, state: 'todo', note: '' }, current: n.id === current, onPick },
    draggable: false,
    // 大小是定的（和 StageCard 的 h-17 w-46 一致）：每次刷新都是新的节点对象，不给大小的话 React Flow 要重新量过才显示
    width: NODE.w,
    height: NODE.h,
  }))
  const edges: Edge[] = lines.map(e => ({
    id: e.id,
    source: e.from,
    target: e.to,
    sourceHandle: e.sourceHandle,
    targetHandle: e.targetHandle,
    ...(e.route === undefined ? { type: 'smoothstep' } : { type: 'route', data: { route: e.route } }),
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--ink-3)', width: 16, height: 16 },
    ...(e.back ? { className: 'back', style: { strokeDasharray: '4 4' } } : {}),
    ...(e.label === undefined ? {} : { label: e.label }),
  }))
  const rows = Math.ceil(list.length / (wide ? 4 : 2))
  return (
    <section aria-label="阶段" className={cn('chat-canvas relative overflow-hidden rounded-card border border-line', wide ? (rows > 1 ? 'h-80' : 'h-56') : 'h-96')}>
      <div className="absolute inset-0">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={{ padding: { top: '72px', bottom: '40px', left: '48px', right: '48px' }, maxZoom: 1 }}
          minZoom={0.3}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          preventScrolling={false}
          zoomOnScroll={false}
          // 节点不能选中、拖动时 React Flow 让它们不接鼠标：点到的是画布。由画布把点击交给选中阶段（键盘用节点里的按钮）
          onNodeClick={(_, n) => onPick(n.id)}
        >
          <Background color="var(--line)" gap={24} size={1.5} />
          {/* 手机上缩放按钮会压住左边一列的阶段：用双指缩放 */}
          {wide && <Controls showInteractive={false} />}
        </ReactFlow>
      </div>
    </section>
  )
}
