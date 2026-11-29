import { useEffect, useState, type ReactNode } from 'react'
import type { Workbench as Data, WorkbenchTask } from '../api.ts'
import { ActiveTasks } from './ActiveTasks.tsx'
import { Pending } from './Pending.tsx'
import { TaskPane } from './TaskPane.tsx'

/**
 * 工作台上有哪几块、放在哪一栏、什么顺序，只在这里定。每一块是独立的组件，互相不引用。
 * 这一版不开放给用户调整。
 */
type SectionId = 'pending' | 'active'
const LAYOUT: { main: SectionId[]; side: SectionId[] } = { main: ['pending'], side: ['active'] }

/** 工作台：宽屏左边是「等你处理」、右边一栏是「进行中的任务」；窄屏上下排 */
export function Workbench({ data, error, reload }: { data: Data | undefined; error: string | undefined; reload: () => void }) {
  // 右栏里打开的任务：点进行中的一行时原地换成它的详情，返回时回到列表，焦点回到那一行
  const [open, setOpen] = useState<WorkbenchTask>()
  const [returnTo, setReturnTo] = useState<string>()
  // 打开的任务还在进行中时跟着最新的一行（进度会变）；它离开列表（结束）后保留最后一次看到的那一行
  const live = open === undefined ? undefined : data?.active.find(t => t.id === open.id)
  useEffect(() => {
    if (live !== undefined && live !== open) setOpen(live)
  }, [live, open])
  const row = live ?? open
  const sections: Record<SectionId, (d: Data) => ReactNode> = {
    pending: d => <Pending key="pending" items={d.pending} reload={reload} />,
    active: d =>
      row === undefined ? (
        <ActiveTasks key="active" tasks={d.active} total={d.activeTotal} onOpen={setOpen} focus={returnTo} />
      ) : (
        <TaskPane
          key={`pane-${row.id}`}
          row={row}
          onBack={() => {
            setReturnTo(row.id)
            setOpen(undefined)
          }}
        />
      ),
  }
  if (data === undefined) return <p className="m-0 px-4 py-5 text-ink-2 md:px-10 md:py-9">{error === undefined ? '加载中…' : `连接不上服务：${error}（自动重试中）`}</p>
  return (
    <div className="flex flex-col lg:min-h-screen lg:flex-row">
      {/* 宽屏时左栏占满一屏高、不随页面滚动：卡片在自己的列里滚 */}
      <div className="flex min-w-0 flex-col lg:sticky lg:top-0 lg:h-screen lg:flex-1">
        <div className="mx-auto flex w-full max-w-195 flex-col gap-11 px-4 pt-5 pb-8 md:px-10 md:pt-9 lg:min-h-0 lg:flex-1 lg:pb-0">
          {error !== undefined && (
            <p role="alert" className="m-0 text-sm text-destructive">
              连接不上服务：{error}（每 5 秒自动重试）
            </p>
          )}
          {LAYOUT.main.map(id => sections[id](data))}
        </div>
      </div>
      <aside className="flex min-w-0 flex-col gap-11 border-t border-line px-4 pt-6 pb-8 md:px-10 lg:max-w-150 lg:shrink lg:grow-1 lg:basis-115 lg:border-t-0 lg:border-l lg:px-8 lg:pt-9">
        {LAYOUT.side.map(id => sections[id](data))}
      </aside>
    </div>
  )
}
