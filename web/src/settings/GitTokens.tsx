// 设置页「Git 令牌」：一个主机一行（凭据名就是主机名），添加、更换、删除。值只写不读。
// 模型服务的 key 在「模型服务」里管，GitHub App 和账号授权在「代码托管」里管；剩下认不出用途的凭据列在最后，只能删除。
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { deleteCredential, listCredentials, saveCredential, type CredentialsResponse } from '../api.ts'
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
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  MoreIcon,
  SecretInput,
} from '../ui/index.ts'
import { AddButton, Lead, Row, SecretDialog, Section, stamp } from './parts.tsx'

type Item = CredentialsResponse['items'][number]

/** 由别的页签管的凭据：内置模型服务的 key、添加的模型服务的 key、GitHub App 和账号授权 */
const managedElsewhere = (i: Item) =>
  (i.kind === 'api-key' && (i.name === 'deepseek' || i.name === 'anthropic' || i.name.startsWith('model-service.'))) || i.kind === 'github-app' || i.kind === 'github-user'

// 凭据名最长 64 个字符（和存储的规则一致）
const HOST = /^(?=.{1,64}$)[a-z0-9][a-z0-9.-]*(:\d{1,5})?$/

export function GitTokens() {
  const [data, setData] = useState<CredentialsResponse>()
  const [error, setError] = useState<string>()
  const [editing, setEditing] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<Item>()
  const load = () =>
    listCredentials().then(
      d => {
        setData(d)
        setError(undefined)
      },
      (e: Error) => setError(`加载失败：${e.message}`),
    )
  useEffect(() => {
    void load()
  }, [])
  if (data === undefined)
    return error === undefined ? null : (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    )
  const stale = new Map(data.stale.map(s => [s.name, s.explain]))
  const tokens = data.items.filter(i => i.kind === 'token')
  const others = data.items.filter(i => i.kind !== 'token' && !managedElsewhere(i))
  const status = (i: Item) =>
    stale.has(i.name) ? (
      <span className="text-sm text-destructive">读不出来</span>
    ) : data.keyId === undefined || i.kind === 'unknown' || i.updatedAt === 0 ? null : (
      <span className="text-sm text-ink-2">{stamp(i.createdAt, i.updatedAt)}</span>
    )
  return (
    <div className="flex flex-col gap-4">
      {!data.usable && (
        <Alert variant="destructive">
          <AlertDescription>加密凭据用的密钥用不了，不能保存令牌。{data.hint}</AlertDescription>
        </Alert>
      )}
      {error !== undefined && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {/* 换过密钥后读不出来的：按怎么读回来分组，一组一条 */}
      {[
        ...data.stale
          .filter(s => !managedElsewhere(data.items.find(i => i.name === s.name) ?? { name: s.name, kind: 'token', keyId: '', createdAt: 0, updatedAt: 0 }))
          .reduce((m, s) => m.set(s.explain, [...(m.get(s.explain) ?? []), s.name]), new Map<string, string[]>()),
      ].map(([explain, names]) => (
        <Alert key={explain} variant="destructive">
          <AlertDescription>
            {names.join('、')} 读不出来，用到的任务会失败：{explain}。
          </AlertDescription>
        </Alert>
      ))}
      <Section title="Git 令牌" action={data.usable ? <AddButton onClick={() => setAdding(true)}>添加</AddButton> : undefined}>
        {tokens.length === 0 && <Row className="text-sm text-ink-3">还没有 Git 令牌。克隆私有仓库、推送分支和开 PR 都要用到，点「添加」填写。</Row>}
        {[...tokens, ...others].map(i => (
          <Row key={i.name}>
            <Lead name={i.name} {...(i.kind === 'token' ? {} : { sub: i.kind === 'api-key' ? '模型 API key（没有模型服务用它）' : '认不出用途，删掉后重新录入' })} />
            {status(i)}
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${i.name} 的操作`} />}>
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                {i.kind === 'token' && data.usable && (
                  <>
                    <MenuItem onClick={() => setEditing(i.name)}>更换令牌</MenuItem>
                    <MenuSeparator />
                  </>
                )}
                <MenuItem className="text-destructive" onClick={() => setRemoving(i)}>
                  {i.kind === 'token' ? '删除令牌' : '删除'}
                </MenuItem>
              </MenuContent>
            </Menu>
          </Row>
        ))}
      </Section>
      <SecretDialog
        title={`${editing ?? ''} 的令牌`}
        label="令牌"
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        onSave={async value => {
          const r = await saveCredential({ name: editing!, kind: 'token', value })
          if (!r.ok) return r.error
          void load()
          return undefined
        }}
      />
      <AddToken open={adding} existing={data.items.map(i => i.name)} onClose={() => setAdding(false)} onAdded={() => void load()} />
      <Dialog open={removing !== undefined} onOpenChange={o => !o && setRemoving(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除 {removing?.name}</DialogTitle>
            <DialogDescription>用到它的任务会读不到它。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                const name = removing!.name
                setRemoving(undefined)
                void deleteCredential(name).then(r => {
                  if (r.ok) void load()
                  else setError(r.error)
                })
              }}
            >
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const guideLink = 'text-ink-2 underline decoration-ink-3 underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink'

/** 去哪里创建令牌、要给哪些权限：按填的主机给 GitHub 或 GitLab 的说明，认不出来时两种都给。一句一行 */
function tokenGuide(host: string): ReactNode {
  const github = (
    <>
      GitHub：在{' '}
      <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer" className={guideLink}>
        Settings → Developer settings → Fine-grained tokens
      </a>{' '}
      中创建，仓库权限选择 Contents 和 Pull requests 的读写权限。
    </>
  )
  const gitlab = <>GitLab：在 Preferences → Access tokens 中创建，勾选 write_repository 和 api 两项权限。</>
  const lines = host === '' || host === 'github.com' ? [github] : host.includes('gitlab') ? [gitlab] : [github, gitlab]
  return (
    <>
      令牌需要能推送分支和创建 PR。
      {lines.map((l, k) => (
        <Fragment key={k}>
          <br />
          {l}
        </Fragment>
      ))}
    </>
  )
}

function AddToken({ open, existing, onClose, onAdded }: { open: boolean; existing: string[]; onClose: () => void; onAdded: () => void }) {
  const [host, setHost] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const close = () => {
    setHost('')
    setValue('')
    setError(undefined)
    onClose()
  }
  const taken = existing.includes(host)
  const bad = host !== '' && !HOST.test(host)
  return (
    <Dialog open={open} onOpenChange={o => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>添加 Git 令牌</DialogTitle>
          <DialogDescription>保存后不再显示，只能更换或删除。</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field {...(bad || taken ? { 'data-invalid': true } : {})}>
            <FieldLabel htmlFor="git-host">主机</FieldLabel>
            <Input
              id="git-host"
              placeholder="例如 github.com"
              spellCheck={false}
              value={host}
              aria-invalid={bad || taken}
              onChange={e => {
                setHost(e.target.value.trim().toLowerCase())
                setError(undefined)
              }}
            />
            {bad ? (
              <FieldError>只填写主机名（最长 64 个字符），例如 github.com、git.example.com:8443。</FieldError>
            ) : taken ? (
              <FieldError>这个主机已经有令牌，可以在列表里更换。</FieldError>
            ) : (
              <FieldDescription>填写仓库地址里的主机名：仓库地址是 https://github.com/acme/app 时，填写 github.com。</FieldDescription>
            )}
          </Field>
          <Field {...(error === undefined ? {} : { 'data-invalid': true })}>
            <FieldLabel htmlFor="git-token">令牌</FieldLabel>
            <SecretInput id="git-token" value={value} aria-invalid={error !== undefined} onChange={e => setValue(e.target.value)} />
            {error !== undefined ? <FieldError>{error}</FieldError> : <FieldDescription>{tokenGuide(host)}</FieldDescription>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            disabled={host === '' || bad || taken || value.trim() === '' || saving}
            onClick={() => {
              setSaving(true)
              void saveCredential({ name: host, kind: 'token', value }).then(r => {
                setSaving(false)
                if (!r.ok) return setError(r.error)
                onAdded()
                close()
              })
            }}
          >
            {saving ? '正在添加…' : '添加'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
