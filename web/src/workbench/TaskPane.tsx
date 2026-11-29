import { useEffect, useState } from 'react'
import type { Span, TaskDetail } from '../api.ts'
import { getTask } from '../api.ts'
import { Changes } from '../Changes.tsx'
import { ago } from '../format.ts'
import { Button, cn, Segmented, SegmentedItem, SegmentedList, SegmentedPanel } from '../ui/index.ts'
import { ArrowLeftIcon, ExpandIcon } from './icons.tsx'

const LIVE = new Set(['running', 'waiting_user', 'waiting_accept'])
const KIND: Partial<Record<Span['kind'], string>> = { call: '调用', check: '检查', question: '提问', answer: '回答', note: '说明' }

/** 过程：调用、检查、提问、回答、说明。还在进行的在最上面，其余新的在上（模型和工具的明细在完整页面里看） */
const feedOf = (root: Span): Span[] => {
  const out: Span[] = []
  const walk = (s: Span) => {
    if (KIND[s.kind] !== undefined) out.push(s)
    s.children.forEach(walk)
  }
  walk(root)
  return out.sort((a, b) => Number(a.end !== undefined) - Number(b.end !== undefined) || b.start - a.start)
}

/** 一段文字的开头：过程里只看个大概，全文在完整页面里 */
const head = (text: string | undefined) => {
  const t = (text ?? '').trim()
  return t.length > 280 ? `${t.slice(0, 280)}…` : t
}

/** 右栏里的任务详情：阶段、过程和改动；可以返回进行中的任务，或打开完整页面 */
export function TaskPane({ id, onBack }: { id: string; onBack: () => void }) {
  const [task, setTask] = useState<TaskDetail>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      getTask(id).then(
        t => {
          if (stopped) return
          setTask(t)
          setError(undefined)
          if (LIVE.has(t.status)) timer = setTimeout(load, 3000)
        },
        (e: Error) => {
          if (stopped) return
          setError(e.message)
          timer = setTimeout(load, 3000)
        },
      )
    void load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [id])

  const stages = task?.metrics.stages ?? []
  const current = stages.findIndex(s => s.open)
  return (
    <section aria-labelledby="wb-pane-title" className="flex min-w-0 flex-col gap-5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        {/* 打开详情时焦点移到「返回」，键盘和读屏从这里接着走 */}
        <Button variant="ghost" size="sm" onClick={onBack} autoFocus>
          <ArrowLeftIcon width={14} height={14} />
          进行中的任务
        </Button>
        <a href={`#/tasks/${id}`} aria-label="打开完整页面" title="打开完整页面" className="grid size-8 place-items-center rounded-lg text-ink-2 hover:bg-fill hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid">
          <ExpandIcon width={16} height={16} />
        </a>
      </div>
      {task === undefined ? (
        <p className="m-0 text-sm text-ink-3">{error === undefined ? '加载中…' : `读不到这个任务：${error}（自动重试中）`}</p>
      ) : (
        <>
          <h2 id="wb-pane-title" className="m-0 text-title font-semibold wrap-anywhere">
            {task.request.split('\n').find(l => l.trim() !== '') ?? task.id}
          </h2>
          <ol aria-label="阶段" className="m-0 flex list-none gap-1 p-0">
            {stages.map((s, i) => {
              const state = current === -1 ? (task.status === 'done' ? 'done' : 'todo') : i < current ? 'done' : i === current ? 'current' : 'todo'
              return (
                <li key={s.node} aria-current={state === 'current' ? 'step' : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                  <span className={cn('h-0.5 w-full rounded-full bg-fill-2', state === 'done' && 'bg-ink', state === 'current' && 'bg-accent')} />
                  <span className={cn('max-w-full truncate text-sm text-ink-3', state !== 'todo' && 'text-ink')}>{s.node}</span>
                </li>
              )
            })}
          </ol>
          <Segmented defaultValue="log">
            <SegmentedList>
              <SegmentedItem value="log">过程</SegmentedItem>
              <SegmentedItem value="diff">改动</SegmentedItem>
            </SegmentedList>
            <SegmentedPanel value="log">
              <ul className="m-0 flex list-none flex-col gap-4 p-0">
                {feedOf(task.trace).map(s => (
                  <li key={s.id} className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-xs text-ink-3">
                      {s.name} · {KIND[s.kind]}
                      {s.end === undefined ? ' · 进行中' : s.start > 0 ? ` · ${ago(s.start)}` : ''}
                    </span>
                    {head(s.output) !== '' && <span className="text-sm whitespace-pre-wrap text-ink wrap-anywhere">{head(s.output)}</span>}
                  </li>
                ))}
              </ul>
            </SegmentedPanel>
            <SegmentedPanel value="diff">
              <Changes id={task.id} version={task.report.total.calls} />
            </SegmentedPanel>
          </Segmented>
        </>
      )}
    </section>
  )
}
