// 设置里的「成员」页签：名单、权限、邀请链接、重设密码、移除。成员看是只读的名单。原型：只改页面上的状态
import { useState, type ReactNode } from 'react'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  MoreIcon,
  PlusIcon,
  Select,
} from '../ui/index.ts'
import { Avatar } from './People.tsx'
import { LEVEL, type Level, type Member } from './mock.ts'

type Link = { title: string; note: string; url: string }

/** 一次性的链接：邀请和重设密码都是把链接给管理员，由他自己发给对方 */
function LinkDialog({ link, onClose }: { link: Link | undefined; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <Dialog
      open={link !== undefined}
      onOpenChange={o => {
        if (!o) {
          setCopied(false)
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{link?.title}</DialogTitle>
          <DialogDescription>{link?.note}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly aria-label="链接" value={link?.url ?? ''} className="font-mono text-code sm:text-code" onFocus={e => e.target.select()} />
          <Button variant="outline" onClick={() => setCopied(true)}>
            {copied ? '已复制' : '复制'}
          </Button>
        </div>
        <DialogFooter>
          <DialogClose render={<Button />}>完成</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line py-3.5">{children}</div>
}

export function Members({ members, setMembers, me }: { members: Member[]; setMembers: (m: Member[]) => void; me: Member }) {
  const admin = me.level === 'admin'
  const [link, setLink] = useState<Link>()
  const [invites, setInvites] = useState<string[]>(['6 天后过期'])
  const [removing, setRemoving] = useState<Member>()
  const admins = members.filter(m => m.level === 'admin').length
  return (
    <section aria-label="成员" className="flex flex-col border-b border-line">
      {members.map(m => {
        const lastAdmin = m.level === 'admin' && admins === 1
        return (
          <Row key={m.id}>
            <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
              <Avatar member={m} className="size-8 text-sm" />
              <div className="flex min-w-0 flex-col">
                <span className="font-medium text-ink">
                  {m.name}
                  {m.id === me.id && <span className="font-normal text-ink-3">（你）</span>}
                </span>
                <span className="truncate text-sm text-ink-3">
                  {m.username} · {m.github === undefined ? '没有连接 GitHub' : `GitHub @${m.github}`} · {m.seen}来过
                </span>
              </div>
            </div>
            {admin ? (
              <span className="flex flex-none items-center gap-2">
                <Select
                  aria-label={`${m.name} 的权限`}
                  className="w-24 flex-none"
                  disabled={lastAdmin}
                  title={lastAdmin ? '至少要有一个管理员' : undefined}
                  value={m.level}
                  onChange={e => setMembers(members.map(x => (x.id === m.id ? { ...x, level: e.target.value as Level } : x)))}
                >
                  <option value="admin">{LEVEL.admin}</option>
                  <option value="member">{LEVEL.member}</option>
                </Select>
                <Menu>
                  <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${m.name} 的操作`} />}>
                    <MoreIcon />
                  </MenuTrigger>
                  <MenuContent className="min-w-44">
                    <MenuItem onClick={() => setLink({ title: `${m.name} 的重设密码链接`, note: '把链接发给他。1 天内有效，只能用一次。', url: 'https://eos.example.com/reset/8f3k…q2' })}>
                      重设密码
                    </MenuItem>
                    <MenuItem>让他退出登录</MenuItem>
                    {m.id !== me.id && (
                      <>
                        <MenuSeparator />
                        <MenuItem className="text-destructive" onClick={() => setRemoving(m)}>
                          移除
                        </MenuItem>
                      </>
                    )}
                  </MenuContent>
                </Menu>
              </span>
            ) : (
              <span className="text-sm text-ink-2">{LEVEL[m.level]}</span>
            )}
          </Row>
        )
      })}
      {admin &&
        invites.map((exp, i) => (
          <Row key={`invite-${i}`}>
            <div className="flex min-w-0 flex-1 basis-48 flex-col">
              <span className="text-ink-2">还没用的邀请链接</span>
              <span className="text-sm text-ink-3">{exp}</span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setInvites(invites.filter((_, j) => j !== i))}>
              撤销
            </Button>
          </Row>
        ))}
      {admin && (
        <div className="border-t border-line py-2">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5"
            onClick={() => {
              setInvites([...invites, '7 天后过期'])
              setLink({ title: '邀请链接', note: '把链接发给要加入的人。7 天内有效，只能用一次。', url: 'https://eos.example.com/join/c7w1…9x' })
            }}
          >
            <PlusIcon />
            邀请成员
          </Button>
        </div>
      )}
      <LinkDialog link={link} onClose={() => setLink(undefined)} />
      <Dialog open={removing !== undefined} onOpenChange={o => !o && setRemoving(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移除{removing?.name}？</DialogTitle>
            <DialogDescription>他不能再登录。他负责的 2 个进行中的任务会变成没有负责人，要你指定新的负责人；他连接的 GitHub 授权会删掉。他做过的事的记录都保留。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setMembers(members.filter(m => m.id !== removing?.id))
                setRemoving(undefined)
              }}
            >
              移除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
