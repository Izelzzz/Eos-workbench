// 设置页「代码托管」：每个托管平台两行，GitHub App 和账号授权。
// 注册 App 用清单流程：浏览器把清单提交到托管平台，用户在那里确认后跳回 #/settings/forge；平台用带回的 code 换 App 的 id 和私钥，存进凭据存储。
// 账号授权（OAuth）同样整页跳过去再跳回来。跳回来时地址里带的结果（registered、authorized、error）只显示一次。
import { useEffect, useState } from 'react'
import { authorizeForgeUser, deleteCredential, listForgeApps, registerForgeApp, revokeForgeUser, type ForgeAppsResponse } from '../api.ts'
import {
  Alert,
  AlertDescription,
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
  FieldGroup,
  FieldLabel,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  MoreIcon,
} from '../ui/index.ts'
import { dateTime, Lead, Row, Section, stamp } from './parts.tsx'

type App = ForgeAppsResponse['apps'][number]

/** 把字段作为表单 POST 到托管平台：清单要以表单提交，浏览器整页跳过去。 */
const submitForm = (action: string, fields: Record<string, string>) => {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = action
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.append(input)
  }
  document.body.append(form)
  form.submit()
}

/** 要确认的操作：撤销授权、删除 App 的凭据 */
type Pending = { title: string; body: string; action: string; run: () => Promise<string | undefined> }

export function Forge({ query }: { query: string }) {
  // 跳回来带的结果只显示一次：读出来后从地址里去掉，刷新时不再显示
  const [result, setResult] = useState(() => new URLSearchParams(query))
  useEffect(() => {
    if (query === '') return
    setResult(new URLSearchParams(query))
    history.replaceState(null, '', '#/settings/forge')
  }, [query])
  const [data, setData] = useState<ForgeAppsResponse>()
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [registering, setRegistering] = useState<App>()
  const [pending, setPending] = useState<Pending>()
  const load = () => listForgeApps().then(setData, (e: Error) => setError(`加载失败：${e.message}`))
  useEffect(() => {
    void load()
  }, [query])
  // 在托管平台的页面上点了后退：浏览器可能原样恢复这个页面，按钮要能再点
  useEffect(() => {
    const on = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false)
    }
    addEventListener('pageshow', on)
    return () => removeEventListener('pageshow', on)
  }, [])
  const clear = () => {
    setError(undefined)
    setNotice(undefined)
    setResult(new URLSearchParams())
  }
  const authorize = async (a: App) => {
    clear()
    setBusy(true)
    const r = await authorizeForgeUser(a.name)
    if (!r.ok) {
      setBusy(false)
      return setError(r.error)
    }
    location.assign(r.url)
  }
  const revoke = (a: App, login?: string) => {
    const who = login === undefined ? '这条授权' : ` @${login} 的授权`
    setPending({
      title: `撤销${who}`,
      body: '之后推送和开 PR 用 App 自己的身份；App 没装到的仓库用 Git 令牌。',
      action: '撤销授权',
      run: async () => {
        clear()
        const r = await revokeForgeUser(a.name)
        if (!r.ok) return r.error
        setNotice(r.warning === undefined ? `已撤销${who}` : `已在平台上删掉${who}。${r.warning}`)
        void load()
        return undefined
      },
    })
  }
  const removeApp = (a: App) =>
    setPending({
      title: `删除 App 的凭据`,
      body: a.user?.authorized !== undefined ? '账号授权也会用不了：要一并在 GitHub 上撤销，先撤销授权。删除后可以重新注册一个 App。' : '删除后可以重新注册一个 App。',
      action: '删除',
      run: async () => {
        clear()
        const r = await deleteCredential(a.name)
        if (!r.ok) return r.error
        void load()
        return undefined
      },
    })

  const registered = result.get('registered')
  const justDone = data?.apps.find(a => a.name === registered)
  return (
    <div className="flex flex-col gap-4">
      {result.get('error') !== null && (
        <Alert variant="destructive">
          <AlertDescription>注册没有完成：{result.get('error')}</AlertDescription>
        </Alert>
      )}
      {registered !== null && (
        <Alert variant="success">
          <AlertDescription>
            已注册 App「{result.get('app')}」。下一步：把它安装到要用的仓库
            {justDone?.registered?.installUrl !== undefined && (
              <>
                （
                <a href={justDone.registered.installUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  去安装
                </a>
                ）
              </>
            )}
            。
          </AlertDescription>
        </Alert>
      )}
      {result.get('authorized') !== null && (
        <Alert variant="success">
          <AlertDescription>
            已用 @{result.get('authorized')} 的账号授权：之后推送和开 PR 以 @{result.get('authorized')} 的身份进行（仓库要装了 App）。
          </AlertDescription>
        </Alert>
      )}
      {notice !== undefined && (
        <Alert variant="success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {error !== undefined && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {data !== undefined && !data.usable && (
        <Alert variant="destructive">
          <AlertDescription>加密凭据用的密钥用不了，注册后存不了 App 的凭据。{data.hint}</AlertDescription>
        </Alert>
      )}
      {data !== undefined && (
        <Section title="代码托管">
          {data.apps.map(a => (
            <AppRows
              key={a.name}
              app={a}
              busy={busy}
              usable={data.usable}
              onRegister={() => setRegistering(a)}
              onAuthorize={() => void authorize(a)}
              onRevoke={login => revoke(a, login)}
              onRemove={() => removeApp(a)}
            />
          ))}
          <p className="m-0 border-t border-line py-3 text-sm text-ink-3">推送和开 PR 时依次用：账号授权、App、Git 令牌。</p>
        </Section>
      )}
      <Register
        app={registering}
        callbackUrl={data?.callbackUrl ?? ''}
        onClose={() => setRegistering(undefined)}
        onSubmit={async (appName, org) => {
          clear()
          const r = await registerForgeApp({ name: registering!.name, appName, ...(org === '' ? {} : { org }) })
          if (!r.ok) return r.error
          submitForm(r.action, r.fields)
          return undefined
        }}
      />
      <Confirm pending={pending} onClose={() => setPending(undefined)} />
    </div>
  )
}

function AppRows({
  app: a,
  busy,
  usable,
  onRegister,
  onAuthorize,
  onRevoke,
  onRemove,
}: {
  app: App
  busy: boolean
  usable: boolean
  onRegister: () => void
  onAuthorize: () => void
  onRevoke: (login?: string) => void
  onRemove: () => void
}) {
  const auth = a.user?.authorized
  return (
    <>
      <Row>
        <Lead name="GitHub App" sub={`${a.host}${a.registered === undefined ? '' : ` · 凭据 ${a.name}`}`} />
        {a.registered === undefined ? (
          <Button variant="outline" size="sm" disabled={!usable} onClick={onRegister}>
            注册
          </Button>
        ) : (
          <>
            {a.registered.error === undefined ? (
              <span className="text-sm text-ink-2">已注册 · {stamp(a.registered.createdAt, a.registered.updatedAt)}</span>
            ) : (
              <span className="text-sm text-destructive">读不出来</span>
            )}
            {a.registered.installUrl !== undefined && (
              <a
                href={a.registered.installUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-ink underline decoration-ink-3 underline-offset-4 hover:text-ink-2 focus-visible:outline-2 focus-visible:outline-ink"
              >
                安装到仓库
              </a>
            )}
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="GitHub App 的操作" />}>
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                <MenuItem className="text-destructive" onClick={onRemove}>
                  删除 App 的凭据
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
        {a.registered?.error !== undefined && <p className="m-0 w-full text-sm wrap-anywhere text-destructive">App 的凭据读不出来，用 App 推送和开 PR 会失败：{a.registered.error}</p>}
      </Row>
      {/* App 删掉了、授权还在时也列出来，好撤销 */}
      {a.user !== undefined && (a.registered !== undefined || a.user.authorized !== undefined) && (
        <Row>
          <Lead name="账号授权" sub={auth !== undefined && 'login' in auth ? `@${auth.login} · PR 的作者是这个人` : '没人授权时，PR 的作者是 App'} />
          {auth !== undefined && 'error' in auth && <span className="text-sm text-destructive">读不出来</span>}
          {auth !== undefined && 'login' in auth && <span className="text-sm text-ink-2">已授权 · 授权于 {dateTime(auth.createdAt)}</span>}
          {auth === undefined ? (
            a.user.unavailable === undefined && (
              <Button variant="outline" size="sm" disabled={busy || !usable} onClick={onAuthorize}>
                {busy ? '正在跳转…' : `用 ${a.host} 账号授权`}
              </Button>
            )
          ) : (
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="账号授权的操作" />}>
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                {a.user.unavailable === undefined && (
                  <>
                    <MenuItem onClick={onAuthorize}>换一个人授权</MenuItem>
                    <MenuSeparator />
                  </>
                )}
                <MenuItem className="text-destructive" onClick={() => onRevoke('login' in auth ? auth.login : undefined)}>
                  撤销授权
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
          {auth !== undefined && 'error' in auth && <p className="m-0 w-full text-sm wrap-anywhere text-destructive">授权用不了：{auth.error}</p>}
          {a.user.unavailable !== undefined && <p className="m-0 w-full text-sm wrap-anywhere text-ink-3">现在不能授权：{a.user.unavailable}</p>}
        </Row>
      )}
    </>
  )
}

function Register({
  app,
  callbackUrl,
  onClose,
  onSubmit,
}: {
  app: App | undefined
  callbackUrl: string
  onClose: () => void
  onSubmit: (appName: string, org: string) => Promise<string | undefined>
}) {
  // App 名字在托管平台上全局唯一：默认带一段随机字符，减少重名
  const [appName, setAppName] = useState(() => `eos-${Math.random().toString(36).slice(2, 8)}`)
  const [org, setOrg] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  // 跳到托管平台后点了后退（页面原样恢复）、关掉再打开：按钮要能再点
  useEffect(() => setBusy(false), [app])
  useEffect(() => {
    const on = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false)
    }
    addEventListener('pageshow', on)
    return () => removeEventListener('pageshow', on)
  }, [])
  return (
    <Dialog
      open={app !== undefined}
      onOpenChange={o => {
        if (!o) {
          setError(undefined)
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>注册 GitHub App</DialogTitle>
          <DialogDescription>
            到 {app?.host} 确认后跳回 <span className="font-mono text-xs wrap-anywhere">{callbackUrl}</span>：团队成员要能打开这个地址（部署时设{' '}
            <span className="font-mono text-xs">EOS_PUBLIC_URL</span>）。
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="app-name">App 名字</FieldLabel>
            <Input id="app-name" spellCheck={false} maxLength={app?.appNameMax} value={appName} onChange={e => setAppName(e.target.value)} />
            <FieldDescription>最多 {app?.appNameMax} 个字符，不能和 GitHub 上已有的 App 重名。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="app-org">组织</FieldLabel>
            <Input id="app-org" spellCheck={false} placeholder="留空时注册在你的个人账号下" value={org} onChange={e => setOrg(e.target.value)} />
          </Field>
          <p className="m-0 text-sm text-ink-3">权限：Contents 读写（推任务分支）、Pull requests 读写（开 PR）、Metadata 只读。</p>
        </FieldGroup>
        {error !== undefined && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            disabled={appName.trim() === '' || busy}
            onClick={() => {
              setBusy(true)
              void onSubmit(appName.trim(), org.trim()).then(err => {
                // 成功时浏览器整页跳走；失败时留在对话框里
                if (err !== undefined) {
                  setBusy(false)
                  setError(err)
                }
              })
            }}
          >
            {busy ? '正在跳转…' : `到 ${app?.host ?? ''} 注册`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Confirm({ pending, onClose }: { pending: Pending | undefined; onClose: () => void }) {
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const close = () => {
    setError(undefined)
    onClose()
  }
  return (
    <Dialog open={pending !== undefined} onOpenChange={o => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{pending?.title}</DialogTitle>
          <DialogDescription>{pending?.body}</DialogDescription>
        </DialogHeader>
        {error !== undefined && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void pending!.run().then(err => {
                setBusy(false)
                if (err === undefined) close()
                else setError(err)
              })
            }}
          >
            {busy ? '正在处理…' : pending?.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
