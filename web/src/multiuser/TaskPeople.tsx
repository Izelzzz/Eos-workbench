// 任务详情页头里的人：负责人、被授权的人，以及「授权」「转交」两个对话框。原型：只改页面上的状态
import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  PlusIcon,
  Select,
  XIcon,
} from '../ui/index.ts'
import { Avatar, Person } from './People.tsx'
import { ACTIONS, memberOf, type Action, type Grant, type Member } from './mock.ts'

type Props = {
  members: Member[]
  owner: string
  grants: Grant[]
  /** 现在看页面的人能不能转交和授权：负责人和管理员能 */
  manage: boolean
  onOwner: (id: string) => void
  onGrants: (g: Grant[]) => void
}

export function TaskPeople({ members, owner, grants, manage, onOwner, onGrants }: Props) {
  const [granting, setGranting] = useState(false)
  const [moving, setMoving] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <span className="flex items-center gap-2">
        <span className="text-ink-3">负责人</span>
        <Person member={memberOf(members, owner)} />
      </span>
      {grants.length > 0 && (
        <span className="flex items-center gap-2">
          <span className="text-ink-3">授权给</span>
          <span className="flex items-center gap-3">
            {grants.map(g => (
              <Person key={g.member} member={memberOf(members, g.member)} />
            ))}
          </span>
        </span>
      )}
      {manage && (
        <span className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setGranting(true)}>
            授权
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMoving(true)}>
            转交
          </Button>
        </span>
      )}
      <GrantDialog open={granting} onClose={() => setGranting(false)} members={members} owner={owner} grants={grants} onGrants={onGrants} />
      <TransferDialog open={moving} onClose={() => setMoving(false)} members={members} owner={owner} onOwner={onOwner} />
    </div>
  )
}

/** 授权：一个人一块，逐项勾选能做什么；下面加人 */
function GrantDialog({ open, onClose, members, owner, grants, onGrants }: { open: boolean; onClose: () => void; members: Member[]; owner: string; grants: Grant[]; onGrants: (g: Grant[]) => void }) {
  const [adding, setAdding] = useState('')
  const rest = members.filter(m => m.id !== owner && m.level !== 'admin' && !grants.some(g => g.member === m.id))
  const toggle = (member: string, a: Action, on: boolean) => onGrants(grants.map(g => (g.member !== member ? g : { ...g, actions: on ? [...g.actions, a] : g.actions.filter(x => x !== a) })))
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>授权</DialogTitle>
          <DialogDescription>让别的成员帮你处理这个任务。只对这一个任务有效，随时可以收回。</DialogDescription>
        </DialogHeader>
        {grants.map(g => {
          const m = memberOf(members, g.member)
          return (
            <fieldset key={g.member} className="m-0 flex min-w-0 flex-col gap-2 border-0 border-t border-line p-0 pt-4">
              <legend className="sr-only">{m.name} 能做的事</legend>
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 font-medium">
                  <Avatar member={m} />
                  {m.name}
                </span>
                <Button variant="ghost" size="sm" onClick={() => onGrants(grants.filter(x => x.member !== g.member))}>
                  <XIcon />
                  收回
                </Button>
              </div>
              <div className="flex flex-col gap-1.5">
                {ACTIONS.map(a => (
                  <label key={a.id} className="flex cursor-pointer items-start gap-2.5 text-control">
                    <input type="checkbox" className="mt-0.5 size-4 flex-none accent-ink" checked={g.actions.includes(a.id)} onChange={e => toggle(g.member, a.id, e.target.checked)} />
                    <span className="flex flex-col">
                      <span className="text-ink">{a.label}</span>
                      {a.note !== undefined && g.actions.includes(a.id) && <span className="text-xs text-ink-2">{a.note}</span>}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )
        })}
        {rest.length > 0 && (
          <div className="flex items-end gap-2 border-t border-line pt-4">
            <Field>
              <FieldLabel htmlFor="grant-add">加一个人</FieldLabel>
              <Select id="grant-add" value={adding} onChange={e => setAdding(e.target.value)}>
                <option value="">选一个成员</option>
                {rest.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="outline"
              disabled={adding === ''}
              onClick={() => {
                onGrants([...grants, { member: adding, actions: ['answer'] }])
                setAdding('')
              }}
            >
              <PlusIcon />
              添加
            </Button>
          </div>
        )}
        <p className="m-0 text-xs text-ink-3">管理员不用授权，本来就能处理所有任务。</p>
        <DialogFooter>
          <DialogClose render={<Button />}>完成</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TransferDialog({ open, onClose, members, owner, onOwner }: { open: boolean; onClose: () => void; members: Member[]; owner: string; onOwner: (id: string) => void }) {
  const [to, setTo] = useState('')
  const target = members.find(m => m.id === to)
  const noGithub = target !== undefined && target.github === undefined
  return (
    <Dialog
      open={open}
      onOpenChange={o => {
        if (!o) {
          setTo('')
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>转交负责人</DialogTitle>
          <DialogDescription>转交后，这个任务的卡片出现在他的「等你处理」里，之后的推送和 PR 用他的 GitHub 身份。</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="transfer-to">转交给</FieldLabel>
          <Select id="transfer-to" aria-invalid={noGithub} value={to} onChange={e => setTo(e.target.value)}>
            <option value="">选一个成员</option>
            {members
              .filter(m => m.id !== owner)
              .map(m => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </Select>
          {!noGithub && <FieldDescription>已有的授权保留，新的负责人可以改。</FieldDescription>}
          <FieldError>{noGithub ? `${target.name}还没有连接 GitHub，不能负责 GitHub 仓库上的任务。请他先在自己的账号菜单里连接。` : ''}</FieldError>
        </Field>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            disabled={to === '' || noGithub}
            onClick={() => {
              onOwner(to)
              setTo('')
              onClose()
            }}
          >
            转交
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
