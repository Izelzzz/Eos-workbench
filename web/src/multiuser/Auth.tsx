// 登录页和设置账号的页面（邀请、初始化、重设密码共用一个版式）。原型：不发请求，只演示状态
import { useState, type ReactNode } from 'react'
import { Button, Field, FieldDescription, FieldError, FieldGroup, FieldLabel, Input } from '../ui/index.ts'

function AuthShell({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-1 flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-7">
        <div className="flex flex-col gap-4">
          <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-control bg-ink text-lg font-semibold text-surface">
            E
          </span>
          <div className="flex flex-col gap-1">
            <h1 className="m-0 text-title leading-tight font-semibold tracking-title">{title}</h1>
            {lead !== undefined && <p className="m-0 text-ink-2">{lead}</p>}
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}

const MAX_TRIES = 5

/** 登录：用户名和密码。原型里密码填 wrong 算输错，连续 5 次后锁定 */
export function Login({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [tries, setTries] = useState(0)
  const locked = tries >= MAX_TRIES
  return (
    <AuthShell title="登录 Eos">
      <form
        className="flex flex-col gap-6"
        onSubmit={e => {
          e.preventDefault()
          if (password === 'wrong') {
            setTries(tries + 1)
            setPassword('')
          } else onDone()
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="login-username">用户名</FieldLabel>
            <Input id="login-username" autoComplete="username" spellCheck={false} disabled={locked} value={username} onChange={e => setUsername(e.target.value.trim())} />
          </Field>
          <Field {...(tries > 0 ? { 'data-invalid': '' } : {})}>
            <FieldLabel htmlFor="login-password">密码</FieldLabel>
            <Input
              id="login-password"
              type="password"
              autoComplete="current-password"
              disabled={locked}
              aria-invalid={tries > 0 && !locked}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
            <FieldError>{locked ? '连续输错 5 次，这个账号 15 分钟后才能再登录。' : tries > 0 ? `用户名或密码不对。再错 ${MAX_TRIES - tries} 次，这个账号会锁定 15 分钟。` : ''}</FieldError>
          </Field>
        </FieldGroup>
        <Button type="submit" disabled={locked || username === '' || password === ''}>
          登录
        </Button>
      </form>
      <p className="m-0 text-sm text-ink-3">没有账号或忘了密码，找团队的管理员要一个链接。</p>
    </AuthShell>
  )
}

export type SetupKind = 'invite' | 'init' | 'reset'
const SETUP: Record<SetupKind, { title: string; lead: string; button: string }> = {
  invite: { title: '加入 Eos', lead: '林晓邀请你加入团队。', button: '创建账号' },
  init: { title: '初始化 Eos', lead: '你会成为第一个管理员。', button: '创建管理员账号' },
  reset: { title: '重设密码', lead: '账号 zhouyuan', button: '保存新密码' },
}

/** 设置账号：邀请链接、第一次启动的初始化链接、管理员给的重设密码链接，打开后都是这个页面 */
export function Setup({ kind, onDone }: { kind: SetupKind; onDone: () => void }) {
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [tried, setTried] = useState(false)
  const s = SETUP[kind]
  const short = password.length < 10
  const differ = password !== again
  const badName = kind !== 'reset' && !/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username)
  return (
    <AuthShell title={s.title} lead={s.lead}>
      <form
        className="flex flex-col gap-6"
        onSubmit={e => {
          e.preventDefault()
          setTried(true)
          if (!short && !differ && !badName && (kind === 'reset' || name.trim() !== '')) onDone()
        }}
      >
        <FieldGroup>
          {kind !== 'reset' && (
            <>
              <Field>
                <FieldLabel htmlFor="setup-username">用户名</FieldLabel>
                <Input id="setup-username" autoComplete="username" spellCheck={false} aria-invalid={tried && badName} value={username} onChange={e => setUsername(e.target.value.trim())} />
                {!(tried && badName) && <FieldDescription>登录用，以后不能改。小写字母、数字、- 和 _，3 到 32 位。</FieldDescription>}
                <FieldError>{tried && badName ? '用户名只能用小写字母、数字、- 和 _，3 到 32 位，以字母或数字开头。' : ''}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor="setup-name">名字</FieldLabel>
                <Input id="setup-name" autoComplete="name" aria-invalid={tried && name.trim() === ''} value={name} onChange={e => setName(e.target.value)} />
                {!(tried && name.trim() === '') && <FieldDescription>团队里的人看到的名字。</FieldDescription>}
                <FieldError>{tried && name.trim() === '' ? '填一个名字。' : ''}</FieldError>
              </Field>
            </>
          )}
          <Field>
            <FieldLabel htmlFor="setup-password">{kind === 'reset' ? '新密码' : '密码'}</FieldLabel>
            <Input id="setup-password" type="password" autoComplete="new-password" aria-invalid={tried && short} value={password} onChange={e => setPassword(e.target.value)} />
            {!(tried && short) && <FieldDescription>至少 10 位。</FieldDescription>}
            <FieldError>{tried && short ? `密码要至少 10 位，现在是 ${password.length} 位。` : ''}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="setup-again">再输一次</FieldLabel>
            <Input id="setup-again" type="password" autoComplete="new-password" aria-invalid={tried && !short && differ} value={again} onChange={e => setAgain(e.target.value)} />
            <FieldError>{tried && !short && differ ? '两次输入的密码不一样。' : ''}</FieldError>
          </Field>
        </FieldGroup>
        <Button type="submit">{s.button}</Button>
      </form>
    </AuthShell>
  )
}
