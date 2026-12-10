import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import type { TaskDetail } from '../api.ts'
import { getTask } from '../api.ts'
import { Header } from './Header.tsx'
import { currentStage, isLive, stagesOf } from './model.ts'
import { Notices } from './Notices.tsx'
import { Facts } from './Rail.tsx'
import { taskHref, type TaskRoute } from './route.ts'
import { Tabs } from './Tabs.tsx'
import { Waiting } from './Waiting.tsx'

// React Flow 只有这一块用到：单独打包，打开任务页时才加载
const StageFlow = lazy(() => import('./StageFlow.tsx'))

const POLL_MS = 2000

/**
 * 任务详情页上有哪几块、放在哪一栏、什么顺序，只在这里定。每一块是独立的组件，互相不引用。
 * main 是左边的主栏，side 是右栏（窄屏排在主栏下面）
 */
type PartId = 'header' | 'notices' | 'waiting' | 'stages' | 'tabs' | 'facts'
const LAYOUT: { main: PartId[]; side: PartId[] } = { main: ['header', 'notices', 'waiting', 'stages', 'tabs'], side: ['facts'] }

/** 任务详情：一个任务完整的过程记录。进行中、等你处理时每 2 秒刷新；服务连不上时显示错误，接着重试 */
export function TaskPage({ route }: { route: TaskRoute }) {
  const [task, setTask] = useState<TaskDetail>()
  const [error, setError] = useState<string>()
  const [now, setNow] = useState(Date.now())
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState<string>()
  const [picked, setPicked] = useState<string | undefined>(route.node)
  // 同一个任务里换了地址里的阶段（例如点了别处带 ?node= 的链接）：跟着换
  useEffect(() => setPicked(route.node), [route.node])
  // 操作的结果只停留几秒，过时的提示不会一直挂在页面上
  useEffect(() => {
    if (notice === undefined) return
    const t = setTimeout(() => setNotice(undefined), 6000)
    return () => clearTimeout(t)
  }, [notice])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const load = async () => {
      try {
        const t = await getTask(route.id)
        if (stopped) return
        setTask(t)
        setNow(Date.now())
        setError(undefined)
        if (isLive(t)) timer = setTimeout(load, POLL_MS)
      } catch (e) {
        if (stopped) return
        setError((e as Error).message)
        timer = setTimeout(load, POLL_MS)
      }
    }
    void load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [route.id, reload])

  if (task === undefined) return <p className="m-0 px-4 py-5 text-ink-2 md:px-10 md:py-8">{error === undefined ? '加载中…' : `${error}（自动重试中）`}</p>
  const stages = stagesOf(task)
  // 没选过时跟着任务走到的阶段；地址里的阶段不存在时也一样
  const node = picked !== undefined && stages.some(s => s.id === picked) ? picked : currentStage(stages)
  // 选中的阶段写进地址（不新增历史记录）：刷新、分享链接时还是这个阶段
  const pick = (id: string) => {
    setPicked(id)
    history.replaceState(null, '', taskHref({ id: route.id, node: id }))
  }
  const changed = (n?: string) => {
    if (n !== undefined) setNotice(n)
    setReload(r => r + 1)
  }
  const parts: Record<PartId, () => ReactNode> = {
    header: () => <Header key="header" task={task} onChanged={changed} />,
    notices: () => <Notices key="notices" task={task} notice={notice} error={error} onChanged={changed} />,
    waiting: () => <Waiting key="waiting" task={task} onDone={changed} notify={setNotice} />,
    stages: () => (
      <Suspense key="stages" fallback={<div className="h-56 rounded-card border border-line" />}>
        <StageFlow graph={task.graph} stages={stages} current={node} onPick={pick} />
      </Suspense>
    ),
    tabs: () => <Tabs key="tabs" task={task} node={node} now={now} />,
    facts: () => <Facts key="facts" task={task} />,
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 py-5 md:px-10 md:py-8">{LAYOUT.main.map(id => parts[id]())}</div>
      <aside aria-label="任务信息" className="flex min-w-0 flex-none flex-col gap-7 border-t border-line px-4 py-6 md:px-10 lg:w-sm lg:border-t-0 lg:border-l lg:px-7 lg:py-8">
        {LAYOUT.side.map(id => parts[id]())}
      </aside>
    </div>
  )
}
