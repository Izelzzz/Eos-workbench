// 团队约定里角色（Agent 模板）页的原型：左边是角色列表，右边上面用下拉选执行器、模型、思考强度，下面是模板原文。
// 下拉和原文是同一份内容：改下拉会改原文里对应的那一行，改原文下拉也跟着变。数据是假的，保存只改页面上的状态
import { useState } from 'react'
import {
  ArrowLeftIcon,
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldLabel,
  Select,
  Textarea,
} from '../ui/index.ts'
import { EXECUTORS, field, ROLES, setField, type ExecutorOption, type Role } from './mock.ts'

const EFFORT: [string, string][] = [
  ['low', '低'],
  ['high', '高'],
  ['max', '最高'],
]

const executorOf = (yaml: string): { chosen: string | undefined; ex: ExecutorOption | undefined } => {
  const chosen = field(yaml, 'executor')
  return { chosen, ex: chosen === undefined ? EXECUTORS[0] : EXECUTORS.find(e => e.id === chosen) }
}

/** 这份内容现在不能保存的原因：执行器不存在、模型不是这个执行器的、执行器做不到角色要求的事 */
const problemOf = (yaml: string): string | undefined => {
  const { chosen, ex } = executorOf(yaml)
  if (ex === undefined) return `没有名为「${chosen}」的执行器。`
  const model = field(yaml, 'model')
  if (model !== undefined && !ex.models.includes(model)) return `${ex.name} 没有模型 ${model}。换一个模型，或者改成执行器的默认模型。`
  const skills = field(yaml, 'skills')
  if (ex.noSkills === true && skills !== undefined && skills !== '[]') return `这个执行器不支持技能，而这个角色用了技能 ${skills.replace(/[[\]]/g, '')}。换一个执行器，或者去掉 skills 这一行。`
  return undefined
}

/** 列表里每个角色下面的一行：由谁跑 */
const runnerOf = (yaml: string): string => {
  const { chosen, ex } = executorOf(yaml)
  return `${ex?.name ?? chosen ?? ''} · ${field(yaml, 'model') ?? '默认模型'}`
}

function RoleList({ roles, drafts, current, onPick }: { roles: Role[]; drafts: Record<string, string>; current: string; onPick: (name: string) => void }) {
  return (
    <nav aria-label="角色" className="flex flex-none flex-col gap-0.5 max-lg:hidden lg:w-56">
      {roles.map(r => (
        <a
          key={r.name}
          href={`#/conventions/template/${r.name}`}
          aria-current={r.name === current ? 'page' : undefined}
          onClick={e => {
            e.preventDefault()
            onPick(r.name)
          }}
          className={cn(
            'flex flex-col rounded-control px-3 py-2 text-ink no-underline transition-colors duration-150 hover:bg-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink focus-visible:outline-solid motion-reduce:transition-none',
            r.name === current && 'bg-fill',
          )}
        >
          <span className="font-medium">{r.label}</span>
          <span className="truncate text-xs text-ink-3">{runnerOf(drafts[r.name] ?? r.yaml)}</span>
        </a>
      ))}
    </nav>
  )
}

function Editor({ role, yaml, onChange, onSave, canSave }: { role: Role; yaml: string; onChange: (y: string) => void; onSave: () => void; canSave: boolean }) {
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [sent, setSent] = useState<string>()
  const { chosen, ex } = executorOf(yaml)
  const model = field(yaml, 'model')
  const effort = field(yaml, 'effort')
  const problem = problemOf(yaml)
  const dirty = yaml !== role.yaml
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="m-0 flex flex-wrap items-baseline gap-x-3 text-2xl font-semibold tracking-title">
          {role.label}
          <span className="font-mono text-sm font-normal text-ink-3">{role.name}</span>
        </h1>
        <p className="m-0 text-sm text-ink-3">
          第 {role.version} 版 · {role.updated}更新 · 用在 {role.usedIn.join('、')}
        </p>
      </header>

      <section aria-label="由谁运行" className="flex flex-col gap-3">
        <h2 className="m-0 text-sm font-medium text-ink-2">由谁运行</h2>
        <div className="flex flex-col gap-4 sm:flex-row">
          <Field>
            <FieldLabel htmlFor="role-executor">执行器</FieldLabel>
            <Select
              id="role-executor"
              aria-invalid={problem !== undefined}
              value={chosen ?? ''}
              onChange={e => onChange(setField(setField(yaml, 'model', undefined), 'executor', e.target.value === '' ? undefined : e.target.value))}
            >
              <option value="">平台默认（{EXECUTORS[0]!.name}）</option>
              {EXECUTORS.map(e => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
              {ex === undefined && <option value={chosen}>{chosen}</option>}
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="role-model">模型</FieldLabel>
            <Select id="role-model" value={model ?? ''} onChange={e => onChange(setField(yaml, 'model', e.target.value === '' ? undefined : e.target.value))}>
              <option value="">执行器的默认{ex === undefined ? '' : `（${ex.defaultModel}）`}</option>
              {(ex?.models ?? []).map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {model !== undefined && ex?.models.includes(model) !== true && <option value={model}>{model}</option>}
            </Select>
          </Field>
          <Field className="sm:w-40 sm:flex-none">
            <FieldLabel htmlFor="role-effort">思考强度</FieldLabel>
            <Select id="role-effort" value={effort ?? ''} onChange={e => onChange(setField(yaml, 'effort', e.target.value === '' ? undefined : e.target.value))}>
              <option value="">模型的默认</option>
              {EFFORT.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {problem !== undefined && (
          <p role="alert" className="m-0 text-sm text-destructive">
            {problem}
          </p>
        )}
      </section>

      <section aria-label="模板内容" className="flex flex-col gap-3">
        <h2 className="m-0 text-sm font-medium text-ink-2">模板内容</h2>
        <Textarea aria-label="模板内容" spellCheck={false} rows={16} value={yaml} onChange={e => onChange(e.target.value)} className="resize-y font-mono text-code leading-normal sm:text-code" />
      </section>

      <footer className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        {sent === yaml ? (
          <FieldDescription className="mr-auto">已提交，等管理员批准。批准后保存为新的一版。</FieldDescription>
        ) : (
          dirty && <FieldDescription className="mr-auto">{canSave ? '新建的任务用新的一版，进行中的任务不受影响。' : '只有管理员能改团队约定。你可以把改动提交给管理员批准。'}</FieldDescription>
        )}
        <Button variant="ghost" disabled={!dirty} onClick={() => onChange(role.yaml)}>
          放弃改动
        </Button>
        {canSave ? (
          <Button disabled={!dirty || problem !== undefined} onClick={onSave}>
            保存为第 {role.version + 1} 版
          </Button>
        ) : (
          <Button disabled={!dirty || problem !== undefined || sent === yaml} onClick={() => setAsking(true)}>
            提交给管理员
          </Button>
        )}
      </footer>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>提交给管理员</DialogTitle>
            <DialogDescription>管理员会看到你改了什么和下面的理由。</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="propose-reason">为什么要改</FieldLabel>
            <Textarea id="propose-reason" value={reason} onChange={e => setReason(e.target.value)} />
          </Field>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button
              disabled={reason.trim() === ''}
              onClick={() => {
                setSent(yaml)
                setAsking(false)
              }}
            >
              提交
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** canSave：管理员能直接保存；成员只能把改动提交给管理员 */
export function RolesPage({ canSave = true }: { canSave?: boolean } = {}) {
  const [roles, setRoles] = useState(ROLES)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [current, setCurrent] = useState('developer')
  const role = roles.find(r => r.name === current)!
  return (
    <div className="mx-auto flex max-w-240 flex-col gap-6 pb-16">
      <a href="#/conventions" onClick={e => e.preventDefault()} className="flex w-fit items-center gap-1.5 text-sm text-ink-2 no-underline hover:text-ink">
        <ArrowLeftIcon />
        团队约定
      </a>
      <Select aria-label="角色" className="lg:hidden" value={current} onChange={e => setCurrent(e.target.value)}>
        {roles.map(r => (
          <option key={r.name} value={r.name}>
            {r.label}
          </option>
        ))}
      </Select>
      <div className="flex gap-10">
        <RoleList roles={roles} drafts={drafts} current={current} onPick={setCurrent} />
        <Editor
          canSave={canSave}
          key={current}
          role={role}
          yaml={drafts[current] ?? role.yaml}
          onChange={y => setDrafts({ ...drafts, [current]: y })}
          onSave={() => {
            const yaml = drafts[current] ?? role.yaml
            setRoles(roles.map(r => (r.name === current ? { ...r, yaml, version: r.version + 1, updated: '刚刚' } : r)))
            setDrafts({ ...drafts, [current]: yaml })
          }}
        />
      </div>
    </div>
  )
}
