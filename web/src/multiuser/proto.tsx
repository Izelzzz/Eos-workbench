// 登录和多人协作的原型：登录页、设置账号页、带账号菜单的导航、任务上的授权、成员提交约定改动、设置里的「成员」。
// 顶上一条是原型控制（换页面、换成谁来看），不是界面的一部分。数据是假的。不是正式页面
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../shell/proto.css'
import type { NavId } from '../shell/Nav.tsx'
import { RolesPage } from '../roles/RolesPage.tsx'
import { SettingsPage } from '../settings/SettingsPage.tsx'
import { TaskDetailPage, type TaskPerm } from '../task/TaskDetailPage.tsx'
import { Select } from '../ui/index.ts'
import { Login, Setup, type SetupKind } from './Auth.tsx'
import { Members } from './Members.tsx'
import { ProtoNav } from './ProtoNav.tsx'
import { TaskPeople } from './TaskPeople.tsx'
import { LEVEL, MEMBERS, TASK_GRANTS, TASK_OWNER, memberOf, type Grant } from './mock.ts'

type Screen = 'app' | 'login' | SetupKind
const SCREENS: [Screen, string][] = [
  ['app', '登录以后'],
  ['login', '登录页'],
  ['invite', '打开邀请链接'],
  ['init', '第一次启动（初始化）'],
  ['reset', '打开重设密码的链接'],
]

function App() {
  const [screen, setScreen] = useState<Screen>('app')
  const [members, setMembers] = useState(MEMBERS)
  const [meId, setMeId] = useState('zhou')
  const [page, setPage] = useState<NavId>('tasks')
  const [owner, setOwner] = useState(TASK_OWNER)
  const [grants, setGrants] = useState<Grant[]>(TASK_GRANTS)
  const me = members.find(m => m.id === meId) ?? members[0]!
  const admin = me.level === 'admin'
  const mine = owner === me.id
  const granted = grants.find(g => g.member === me.id)?.actions ?? []
  const full = admin || mine
  const perm: TaskPerm = { accept: full || granted.includes('accept'), correct: full || granted.includes('correct'), abort: full || granted.includes('abort') }
  const role = (id: string): string => {
    const m = memberOf(members, id)
    const bits = [LEVEL[m.level]]
    if (id === owner) bits.push('这个任务的负责人')
    else if (grants.some(g => g.member === id)) bits.push('这个任务上被授权')
    if (m.github === undefined) bits.push('没连接 GitHub')
    return `${m.name}（${bits.join('，')}）`
  }
  return (
    <div className="flex min-h-screen flex-col bg-bg font-sans text-base leading-body text-ink md:h-screen">
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-fill px-4 py-2 text-xs text-ink-2">
        <span className="font-medium">原型控制（不是界面的一部分）</span>
        <label className="flex items-center gap-2">
          页面
          <Select className="w-52" value={screen} onChange={e => setScreen(e.target.value as Screen)}>
            {SCREENS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
        {screen === 'app' && (
          <label className="flex items-center gap-2">
            现在是谁在看
            <Select className="w-72" value={me.id} onChange={e => setMeId(e.target.value)}>
              {members.map(m => (
                <option key={m.id} value={m.id}>
                  {role(m.id)}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>
      {screen === 'login' ? (
        <Login onDone={() => setScreen('app')} />
      ) : screen !== 'app' ? (
        <Setup key={screen} kind={screen} onDone={() => setScreen('app')} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <ProtoNav
            current={page}
            waiting={mine ? 1 : 0}
            me={me}
            onNavigate={setPage}
            onConnect={() => setMembers(members.map(m => (m.id === me.id ? { ...m, github: m.username } : m)))}
            onLogout={() => setScreen('login')}
          />
          {page === 'tasks' ? (
            <TaskDetailPage
              perm={perm}
              {...(mine ? {} : { waitingFor: memberOf(members, owner).name })}
              people={<TaskPeople members={members} owner={owner} grants={grants} manage={full} onOwner={setOwner} onGrants={setGrants} />}
            />
          ) : (
            <main className="min-w-0 flex-1 px-4 py-5 md:overflow-y-auto md:px-10 md:py-9">
              {page === 'conventions' ? (
                <RolesPage key={me.id} canSave={admin} />
              ) : page === 'settings' ? (
                <SettingsPage key={me.id} readOnly={!admin} extra={{ label: '成员', panel: <Members members={members} setMembers={setMembers} me={me} /> }} />
              ) : (
                <p className="m-0 text-sm text-ink-3">这一页不在这次原型里。请看「任务」「团队约定」「设置」，以及左下角的头像。</p>
              )}
            </main>
          )}
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
