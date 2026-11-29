import { useEffect, useState } from 'react'
import type { TaskDetail, WorkbenchTask } from '../api.ts'
import { getTask } from '../api.ts'
import { Changes } from '../Changes.tsx'
import { ago } from '../format.ts'
import { ArrowLeftIcon, Button, buttonVariants, ExpandIcon, Segmented, SegmentedItem, SegmentedList, SegmentedPanel, StageBar } from '../ui/index.ts'
import { excerpt, FEED_KIND, feedOf, isActive, stagesOf } from './pane.ts'

const POLL_MS = 3000

/**
 * 右栏里的任务详情：阶段、过程和改动；可以返回进行中的任务，或打开完整页面。
 * row 是进行中的任务那一行的数据（节点、进度）：任务结束后它不在列表里了，用打开时最后一次看到的。
 */
export function TaskPane({ row, onBack }: { row: WorkbenchTask; onBack: () => void }) {
  const [task, setTask] = useState<TaskDetail>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    // 打开期间一直刷新：任务结束后也可能被重试、修正
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () =>
      getTask(row.id).then(
        t => {
          if (stopped) return
          setTask(t)
          setError(undefined)
          timer = setTimeout(load, POLL_MS)
        },
        (e: Error) => {
          if (stopped) return
          setError(e.message)
          timer = setTimeout(load, POLL_MS)
        },
      )
    void load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [row.id])

  return (
    <section aria-labelledby="wb-pane-title" className="flex min-w-0 flex-col gap-5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        {/* 打开详情时焦点移到「返回」，键盘和读屏从这里接着走 */}
        <Button variant="ghost" size="sm" onClick={onBack} autoFocus>
          <ArrowLeftIcon width={14} height={14} />
          进行中的任务
        </Button>
        <a href={`#/tasks/${row.id}`} aria-label="打开完整页面" title="打开完整页面" className={buttonVariants({ variant: 'ghost', size: 'icon' })}>
          <ExpandIcon />
        </a>
      </div>
      <h2 id="wb-pane-title" className="m-0 text-title font-semibold wrap-anywhere">
        {row.title || row.id}
      </h2>
      {error !== undefined && (
        <p role="alert" className="m-0 text-sm text-destructive">
          读不到这个任务的最新状态：{error}（每 3 秒自动重试）
        </p>
      )}
      <StageBar
        stages={stagesOf(row.nodes, row.done, task?.status ?? 'running')}
        waiting={task === undefined ? row.waiting !== undefined : task.status === 'waiting_user' || task.status === 'waiting_accept'}
      />
      {task === undefined ? (
        error === undefined && <p className="m-0 text-sm text-ink-3">加载中…</p>
      ) : (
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
                    {s.name} · {FEED_KIND[s.kind]}
                    {isActive(s) ? ' · 进行中' : s.start > 0 ? ` · ${ago(s.start)}` : ''}
                  </span>
                  {excerpt(s.output) !== '' && <span className="text-sm whitespace-pre-wrap text-ink wrap-anywhere">{excerpt(s.output)}</span>}
                </li>
              ))}
            </ul>
          </SegmentedPanel>
          <SegmentedPanel value="diff">
            <Changes id={task.id} version={task.report.total.calls} />
          </SegmentedPanel>
        </Segmented>
      )}
    </section>
  )
}
