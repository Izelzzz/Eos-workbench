import { useEffect, useRef, useState } from 'react'
import type { TaskSummary } from './api.ts'
import { getWorkbench, listTasks, type Workbench as WorkbenchData } from './api.ts'
import { ChatsPage, parseChatRoute } from './chats/ChatsPage.tsx'
import { Conventions, parseConventionRoute } from './Conventions.tsx'
import { Improve, parseImproveRoute } from './Improve.tsx'
import { Insights } from './Insights.tsx'
import { NewTask } from './NewTask.tsx'
import { Settings, parseSettingsRoute } from './shell/Settings.tsx'
import { navOf } from './shell/Nav.tsx'
import { Shell } from './shell/Shell.tsx'
import { Workbench } from './workbench/Workbench.tsx'
import { ago, STATUS, statusClass } from './format.ts'
import { parseTaskRoute } from './task/route.ts'
import { TaskPage } from './task/TaskPage.tsx'

const useHash = () => {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash
}

function TaskList() {
  const [tasks, setTasks] = useState<TaskSummary[]>()
  const [error, setError] = useState<string>()
  const [onlyGate, setOnlyGate] = useState(false)
  useEffect(() => {
    // 失败时显示错误，但不停止刷新；服务恢复后自动清掉错误。
    const load = () =>
      listTasks().then(
        t => {
          setTasks(t)
          setError(undefined)
        },
        e => setError(String(e.message)),
      )
    load()
    const timer = setInterval(load, 5000)
    return () => clearInterval(timer)
  }, [])
  if (tasks === undefined) return error ? <p className="error">{error}（自动重试中）</p> : <p className="muted">加载中…</p>
  const head = (
    <div className="list-head">
      <h1>任务</h1>
      <a className="button primary" href="#/new">
        新建任务
      </a>
    </div>
  )
  if (tasks.length === 0)
    return (
      <>
        {head}
        <p className="muted">还没有任务。点「新建任务」开始第一个。</p>
      </>
    )
  const waiting = tasks.filter(t => t.status === 'waiting_accept')
  const shown = onlyGate ? waiting : tasks
  return (
    <>
      {head}
      {error && (
        <p className="notice warn" role="alert">
          连接不上服务：{error}（每 5 秒自动重试）
        </p>
      )}
      {(waiting.length > 0 || onlyGate) && (
        <div className="gate-filter">
          <span>{waiting.length} 个任务在等验收</span>
          <button type="button" className={onlyGate ? 'active' : ''} aria-pressed={onlyGate} onClick={() => setOnlyGate(v => !v)}>
            {onlyGate ? '显示全部' : '只看等验收的'}
          </button>
        </div>
      )}
      <table className="tasks">
        <thead>
          <tr>
            <th>任务</th>
            <th>状态</th>
            <th className="col-workflow">工作流</th>
            <th>需求</th>
            <th className="col-updated">更新</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(t => (
            <tr key={t.id} className={t.status === 'waiting_accept' ? 'awaiting' : ''} onClick={() => (location.hash = `#/tasks/${t.id}`)}>
              <td>
                <a href={`#/tasks/${t.id}`}>{t.id}</a>
              </td>
              <td>
                <span className={`pill ${statusClass(t.status)}`}>{STATUS[t.status]}</span>
              </td>
              <td className="col-workflow">{t.workflow}</td>
              <td className="request">{t.request.split('\n')[0]}</td>
              <td className="muted col-updated">{ago(t.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

/** 工作台的数据：换页时和之后每 5 秒刷新；只用最后一次请求的结果。导航的小圆点和工作台页面共用这一份 */
const useWorkbench = (hash: string) => {
  const [data, setData] = useState<WorkbenchData>()
  const [error, setError] = useState<string>()
  // 在工作台上处理完一件事后马上刷新，不等下一个 5 秒
  const reload = useRef(() => {})
  useEffect(() => {
    // 换页时先刷新一次：在别的页面处理完一件事，回到工作台时不用等下一个 5 秒
    let latest = 0
    const guarded = () => {
      const n = ++latest
      return getWorkbench().then(
        d => {
          if (n !== latest) return
          setData(d)
          setError(undefined)
        },
        e => n === latest && setError(String(e.message)),
      )
    }
    reload.current = () => void guarded()
    void guarded()
    const timer = setInterval(guarded, 5000)
    return () => {
      latest = -1
      clearInterval(timer)
    }
  }, [hash])
  return { data, error, reload: () => reload.current() }
}

export function App() {
  const hash = useHash()
  const wb = useWorkbench(hash)
  const task = parseTaskRoute(hash)
  const id = task?.id
  const conv = parseConventionRoute(hash)
  const improve = parseImproveRoute(hash)
  const settings = parseSettingsRoute(hash)
  const chat = parseChatRoute(hash)
  // 首页和不认识的地址是工作台（和导航的当前项一致）；别的没对上具体页面的地址（例如 #/tasks?x）照旧显示任务列表
  const home = navOf(hash) === 'workbench'
  return (
    <Shell hash={hash} waiting={wb.data?.pending.length ?? 0} bleed={home || chat !== undefined || id !== undefined}>
      {conv !== undefined ? (
        <Conventions route={conv} />
      ) : chat !== undefined ? (
        <ChatsPage route={chat} />
      ) : improve !== undefined ? (
        <Improve route={improve} />
      ) : hash === '#/insights' ? (
        <Insights />
      ) : settings !== undefined ? (
        <Settings {...settings} />
      ) : hash === '#/new' ? (
        <NewTask />
      ) : id !== undefined ? (
        <TaskPage key={task!.id} route={task!} />
      ) : home ? (
        <Workbench {...wb} />
      ) : (
        <TaskList />
      )}
    </Shell>
  )
}
