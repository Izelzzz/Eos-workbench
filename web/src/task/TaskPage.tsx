import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import type { TaskDetail } from '../api.ts'
import { getTask } from '../api.ts'
import { Header } from './Header.tsx'
import { currentStage, isLive, stagesOf } from './model.ts'
import { Notices } from './Notices.tsx'
import { findSpan, locate } from './process.ts'
import { Facts, StepDetail } from './Rail.tsx'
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
type PartId = 'header' | 'notices' | 'waiting' | 'stages' | 'tabs' | 'side'
const LAYOUT: { main: PartId[]; side: PartId[] } = { main: ['header', 'notices', 'waiting', 'stages', 'tabs'], side: ['side'] }

/** 任务详情：一个任务完整的过程记录。进行中、等你处理时每 2 秒刷新；服务连不上时显示错误，接着重试 */
export function TaskPage({ route }: { route: TaskRoute }) {
  const [task, setTask] = useState<TaskDetail>()
  const [error, setError] = useState<string>()
  const [now, setNow] = useState(Date.now())
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState<string>()
  const [picked, setPicked] = useState<string | undefined>(route.node)
  // 过程里展开的调用、选中的一步（右栏换成它的详情）
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [step, setStep] = useState<string>()
  // 地址里带了调用或步骤：数据到了以后定位到它所在的阶段，展开那次调用，选中那一步，滚到它那里。每个地址只做一次
  const applied = useRef<string>(undefined)
  const side = useRef<HTMLElement>(null)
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

  const target = route.step ?? route.call
  useEffect(() => {
    if (task === undefined) return
    const key = `${route.node}|${route.call}|${route.step}`
    if (applied.current === key) return
    applied.current = key
    const at = target === undefined ? undefined : locate(task.trace, target)
    setPicked(at?.node ?? route.node)
    if (at === undefined) return
    setOpen(prev => new Set([...prev, at.call]))
    setStep(at.step)
    // 展开调用、换阶段要等 React 提交：元素出来之前每帧再找一次，最多约 1 秒
    const selector = `[data-${at.step === undefined || at.step === at.call ? 'call' : 'step'}="${CSS.escape(target!)}"]`
    let tries = 60
    const scroll = () => {
      const el = document.querySelector(selector)
      if (el !== null) el.scrollIntoView()
      else if (--tries > 0) requestAnimationFrame(scroll)
    }
    requestAnimationFrame(scroll)
  }, [task, route.node, route.call, route.step, target])

  if (task === undefined) return <p className="m-0 px-4 py-5 text-ink-2 md:px-10 md:py-8">{error === undefined ? '加载中…' : `${error}（自动重试中）`}</p>
  const stages = stagesOf(task)
  // 没选过时跟着任务走到的阶段；地址里的阶段不存在时也一样
  const node = picked !== undefined && stages.some(s => s.id === picked) ? picked : currentStage(stages)
  // 选中的阶段、展开的调用、选中的一步写进地址（不新增历史记录）：刷新、分享链接时还是这里
  const write = (r: Omit<TaskRoute, 'id'>) => history.replaceState(null, '', taskHref({ id: route.id, ...r }))
  const pick = (id: string) => {
    setPicked(id)
    setStep(undefined)
    write({ node: id })
  }
  const toggle = (call: string) => {
    const next = new Set(open)
    if (next.has(call)) next.delete(call)
    else next.add(call)
    setOpen(next)
    // 右栏还开着一步时地址保留它（和它所在的调用）；收起的正是那一步所在的调用时，右栏回到基本信息
    const stepCall = step === undefined ? undefined : locate(task.trace, step)?.call
    if (stepCall === call && !next.has(call)) setStep(undefined)
    const keep = stepCall !== undefined && (stepCall !== call || next.has(call)) ? { call: stepCall, step: step! } : next.has(call) ? { call } : {}
    write({ ...(node === undefined ? {} : { node }), ...keep })
  }
  const pickStep = (id: string, call: string) => {
    setStep(id)
    write({ ...(node === undefined ? {} : { node }), call, step: id })
    // 窄屏上右栏排在最下面：滚过去，不然点了看不到
    if (window.matchMedia('(max-width: 899px)').matches) requestAnimationFrame(() => side.current?.scrollIntoView())
  }
  const closeStep = () => {
    setStep(undefined)
    write(node === undefined ? {} : { node })
  }
  const stepSpan = findSpan(task.trace, step)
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
    tabs: () => <Tabs key="tabs" task={task} node={node} process={{ now, open, onToggle: toggle, picked: step, onPick: pickStep }} />,
    // 右栏：平时是任务的基本信息；选中过程里的一步时换成这一步的详情
    side: () => (stepSpan === undefined ? <Facts key="side" task={task} /> : <StepDetail key="side" step={stepSpan} onClose={closeStep} />),
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 py-5 md:px-10 md:py-8">{LAYOUT.main.map(id => parts[id]())}</div>
      <aside
        ref={side}
        aria-label="任务信息"
        className="flex min-w-0 flex-none flex-col gap-7 border-t border-line px-4 py-6 md:px-10 lg:sticky lg:top-0 lg:h-screen lg:w-sm lg:overflow-y-auto lg:border-t-0 lg:border-l lg:px-7 lg:py-8"
      >
        {LAYOUT.side.map(id => parts[id]())}
      </aside>
    </div>
  )
}
