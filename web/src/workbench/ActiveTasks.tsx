import { useEffect, useRef } from 'react'
import type { WorkbenchTask } from '../api.ts'
import { buttonVariants, ChevronRightIcon, TaskList, TaskRow } from '../ui/index.ts'
import { SectionHead } from './SectionHead.tsx'

/** 进行中的任务：每个一行（最多 10 个，等你处理的在前），点了在这一栏里打开任务详情；「全部」到任务列表 */
export function ActiveTasks({ tasks, total, onOpen, focus }: { tasks: WorkbenchTask[]; total: number; onOpen: (task: WorkbenchTask) => void; focus?: string | undefined }) {
  const list = useRef<HTMLUListElement>(null)
  // 从任务详情返回时，焦点回到刚才打开的那一行
  useEffect(() => {
    const i = focus === undefined ? -1 : tasks.findIndex(t => t.id === focus)
    if (focus === undefined) return
    // 那个任务已经不在列表里（结束了）时，焦点放到第一行，没有行时放到区块标题
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-slot=task-row] button')
    const target = rows?.[i >= 0 ? i : 0] ?? document.getElementById('wb-active')
    target?.focus()
    // 只在返回（focus 变了）时移动焦点，列表刷新时不动
  }, [focus])
  return (
    <section aria-labelledby="wb-active">
      <SectionHead
        id="wb-active"
        title="进行中的任务"
        count={total}
        action={
          <a href="#/tasks" className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'no-underline' })}>
            全部
            <ChevronRightIcon width={14} height={14} />
          </a>
        }
      />
      {tasks.length === 0 ? (
        <p className="m-0 text-sm text-ink-3">
          没有进行中的任务。<a href="#/new">新建一个任务</a>，从一句需求开始。
        </p>
      ) : (
        <TaskList ref={list}>
          {tasks.map(t => (
            <TaskRow key={t.id} name={t.title || t.id} state={t.state} total={t.total} done={t.done} waiting={t.waiting !== undefined} onSelect={() => onOpen(t)} />
          ))}
        </TaskList>
      )}
    </section>
  )
}
