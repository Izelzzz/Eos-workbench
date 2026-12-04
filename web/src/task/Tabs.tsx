import { useMemo, useState } from 'react'
import { bounds as boundsOf } from '../../../src/trace/build.ts'
import type { Span, TaskDetail } from '../api.ts'
import { Changes } from '../Changes.tsx'
import { Detail } from '../Detail.tsx'
import { defaultOpen, TraceTree, visibleRows } from '../Trace.tsx'
import { Segmented, SegmentedItem, SegmentedList, SegmentedPanel } from '../ui/index.ts'
import { span, usageOf } from './model.ts'

const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `${n}`)

/**
 * 过程：选中阶段的 trace。这一版沿用旧的 trace 树和右侧详情，瀑布图在下一个 PR 换上。
 * 默认展开到调用；手动收起的行在刷新时不会被重新展开
 */
function Process({ node, now }: { node: Span | undefined; now: number }) {
  const [open, setOpen] = useState<Set<string>>()
  const [selected, setSelected] = useState<string>()
  const shown = open ?? (node === undefined ? new Set<string>() : defaultOpen(node))
  const rows = useMemo(() => (node === undefined ? [] : visibleRows(node, shown)), [node, shown])
  if (node === undefined || node.children.length === 0) return <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">这个阶段还没有开始。</p>
  const find = (s: Span): Span | undefined => (s.id === selected ? s : s.children.map(find).find(Boolean))
  const toggle = (id: string) => {
    const next = new Set(shown)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpen(next)
  }
  return (
    <div className="split">
      <TraceTree rows={rows} open={shown} selected={selected} bounds={boundsOf(node, now)} now={now} onToggle={toggle} onSelect={setSelected} />
      <Detail span={find(node)} now={now} />
    </div>
  )
}

/** 产出：工作流要求选中阶段（没有要求时是整个任务）交出的文件，和平台产出的链接（分支、PR） */
function Outputs({ task, node }: { task: TaskDetail; node: string | undefined }) {
  const mine = task.outputs.filter(o => o.node === node)
  const files = mine.length > 0 ? mine : task.outputs
  if (files.length === 0 && task.links.length === 0) return <p className="m-0 text-ink-3">工作流没有要求交出文件。</p>
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {files.map(o => (
        <li key={`${o.node}:${o.path}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-line py-2.5 last:border-b">
          <code className="min-w-0 font-mono text-code wrap-anywhere">{o.path}</code>
          <span className="text-sm text-ink-3">
            {o.node}
            {o.sections.length > 0 && ` · 包含 ${o.sections.join('、')}`}
          </span>
        </li>
      ))}
      {task.links.map(l => (
        <li key={l.url} className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-line py-2.5 last:border-b">
          <a
            href={l.url}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 rounded-sm text-ink wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid"
          >
            {l.label}
          </a>
          <span className="text-sm text-ink-3">平台</span>
        </li>
      ))}
    </ul>
  )
}

/** 用量：每个阶段花了多少时间和 token，横条按最长的那个等比例画 */
function Usage({ task }: { task: TaskDetail }) {
  const u = usageOf(task)
  const longest = Math.max(...u.rows.map(r => r.ms), 1)
  if (u.rows.length === 0) return <p className="m-0 text-ink-3">还没有用量。</p>
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-ink-2">
        一共 <span className="font-medium text-ink tabular-nums">{span(u.ms)}</span>，<span className="font-medium text-ink tabular-nums">{fmtTokens(u.tokens)}</span> token。
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {u.rows.map(r => (
          <li key={r.node} className="flex items-center gap-4 border-t border-line py-2.5 last:border-b">
            <span className="w-20 flex-none truncate font-medium">{r.node}</span>
            <span aria-hidden="true" className="flex min-w-0 flex-1">
              <span className="h-1.5 rounded-full bg-ink" style={{ width: `${(r.ms / longest) * 100}%` }} />
            </span>
            <span className="flex-none text-right text-sm text-ink-3 tabular-nums">
              {span(r.ms)} · {fmtTokens(r.tokens)} · {r.calls} 次调用
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 分段切换：过程 / 改动 / 产出 / 用量 */
export function Tabs({ task, node, now }: { task: TaskDetail; node: string | undefined; now: number }) {
  const pr = task.links.findLast(l => l.kind === 'pull-request')
  return (
    <Segmented defaultValue="process">
      <SegmentedList>
        <SegmentedItem value="process">过程</SegmentedItem>
        <SegmentedItem value="changes">改动</SegmentedItem>
        <SegmentedItem value="outputs">产出</SegmentedItem>
        <SegmentedItem value="usage">用量</SegmentedItem>
      </SegmentedList>
      <SegmentedPanel value="process">
        <Process key={node} node={task.trace.children.find(n => n.id === node)} now={now} />
      </SegmentedPanel>
      <SegmentedPanel value="changes">
        <Changes id={task.id} version={task.report.total.calls} {...(pr === undefined ? {} : { pr })} />
      </SegmentedPanel>
      <SegmentedPanel value="outputs">
        <Outputs task={task} node={node} />
      </SegmentedPanel>
      <SegmentedPanel value="usage">
        <Usage task={task} />
      </SegmentedPanel>
    </Segmented>
  )
}
