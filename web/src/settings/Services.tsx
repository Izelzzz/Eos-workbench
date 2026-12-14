// 设置页「模型服务」：一家一行，名字、接口地址、接口类型、key 的状态；填写或更换 key、测试连接、删除 key、添加一家
import { useState, type ReactNode } from 'react'
import { addService, deleteService, deleteServiceKey, saveServiceKey, testService, type KeyStatus, type ServiceInfo, type SettingsResponse } from '../api.ts'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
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
  Select,
} from '../ui/index.ts'
import { AddButton, ago, Lead, Row, SecretDialog, Section } from './parts.tsx'

const host = (url: string): string => {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

const keyText = (k: KeyStatus): ReactNode =>
  k.kind === 'saved' ? (
    <span className="text-sm text-ink-2">已保存{k.updatedAt === undefined ? '' : ` · ${ago(k.updatedAt)}`}</span>
  ) : k.kind === 'env' ? (
    <span className="text-sm text-ink-2">
      来自环境变量 <span className="font-mono text-xs">{k.name}</span>
    </span>
  ) : k.kind === 'error' ? (
    <span className="text-sm text-destructive">读不出来</span>
  ) : (
    <span className="text-sm text-ink-3">没有 key</span>
  )

/** 测试连接的结果：显示在这一行里，直到再操作一次 */
type Tested = { id: string; text: string; ok: boolean }

export function Services({ data, reload }: { data: SettingsResponse; reload: () => void }) {
  const [editing, setEditing] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [tested, setTested] = useState<Tested>()
  const [removing, setRemoving] = useState<ServiceInfo>()
  const current = data.services.find(s => s.id === editing)
  const test = (s: ServiceInfo) => {
    setTested({ id: s.id, text: '正在测试…', ok: true })
    // connected：连上了、key 也被接受，只是列不出模型：不算失败
    void testService(s.id).then(r => setTested({ id: s.id, ok: r.ok || ('connected' in r && r.connected === true), text: r.ok ? `连接正常 · ${r.models.length} 个模型` : r.error }))
  }
  return (
    <Section title="模型服务" action={<AddButton onClick={() => setAdding(true)}>添加</AddButton>}>
      {data.services.map(s => (
        <Row key={s.id}>
          <Lead name={s.name} sub={`${host(s.baseUrl)} · ${s.apiLabel}`} />
          {tested?.id === s.id ? (
            <span role="status" className={tested.ok ? 'min-w-0 text-sm text-ink-2' : 'min-w-0 text-sm wrap-anywhere text-destructive'}>
              {tested.text}
            </span>
          ) : (
            keyText(s.key)
          )}
          {s.key.kind === 'none' && (
            <Button variant="outline" size="sm" onClick={() => setEditing(s.id)}>
              填写 key
            </Button>
          )}
          {(s.key.kind !== 'none' || !s.builtin) && (
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${s.name} 的操作`} />}>
                <MoreIcon />
              </MenuTrigger>
              <MenuContent className="min-w-40">
                {s.key.kind !== 'none' && (
                  <>
                    <MenuItem onClick={() => setEditing(s.id)}>{s.key.kind === 'env' ? '在平台保存 key' : '更换 key'}</MenuItem>
                    <MenuItem onClick={() => test(s)}>测试连接</MenuItem>
                  </>
                )}
                {(s.key.kind === 'saved' || s.key.kind === 'error') && (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      className="text-destructive"
                      onClick={() =>
                        void deleteServiceKey(s.id).then(r => {
                          setTested(r.ok ? undefined : { id: s.id, ok: false, text: r.error })
                          reload()
                        })
                      }
                    >
                      删除 key
                    </MenuItem>
                  </>
                )}
                {!s.builtin && (
                  <MenuItem className="text-destructive" onClick={() => setRemoving(s)}>
                    删除这家服务
                  </MenuItem>
                )}
              </MenuContent>
            </Menu>
          )}
        </Row>
      ))}
      <SecretDialog
        title={`${current?.name ?? ''} 的 API key`}
        label="API key"
        {...(current?.key.kind === 'env' ? { note: '保存后用这里的 key，不再用环境变量里的。' } : {})}
        open={current !== undefined}
        onClose={() => setEditing(undefined)}
        onSave={async value => {
          const r = await saveServiceKey(current!.id, value)
          if (!r.ok) return r.error
          setTested(undefined)
          reload()
          return undefined
        }}
      />
      <AddService open={adding} apis={data.apis} onClose={() => setAdding(false)} onAdded={reload} />
      <RemoveService service={removing} onClose={() => setRemoving(undefined)} onRemoved={reload} />
    </Section>
  )
}

function AddService({ open, apis, onClose, onAdded }: { open: boolean; apis: SettingsResponse['apis']; onClose: () => void; onAdded: () => void }) {
  const empty = { name: '', api: apis[0]?.api ?? '', baseUrl: '', key: '' }
  const [draft, setDraft] = useState(empty)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  /** 服务已经加上、key 没存上：再点只重试保存 key，不再添加一次 */
  const [added, setAdded] = useState<string>()
  const close = () => {
    setDraft(empty)
    setError(undefined)
    setAdded(undefined)
    onClose()
  }
  const save = async () => {
    setSaving(true)
    let id = added
    if (id === undefined) {
      const r = await addService({ name: draft.name.trim(), api: draft.api, baseUrl: draft.baseUrl.trim() })
      if (!r.ok) {
        setSaving(false)
        return setError(r.error)
      }
      id = r.id
      setAdded(id)
      onAdded()
    }
    if (id !== undefined && draft.key.trim() !== '') {
      const k = await saveServiceKey(id, draft.key)
      if (!k.ok) {
        setSaving(false)
        return setError(`已添加，但 key 没有保存：${k.error}`)
      }
      onAdded()
    }
    setSaving(false)
    close()
  }
  return (
    <Dialog open={open} onOpenChange={o => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>添加模型服务</DialogTitle>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="svc-name">名字</FieldLabel>
            <Input id="svc-name" maxLength={40} disabled={added !== undefined} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="svc-api">接口类型</FieldLabel>
            <Select id="svc-api" disabled={added !== undefined} value={draft.api} onChange={e => setDraft({ ...draft, api: e.target.value })}>
              {apis.map(a => (
                <option key={a.api} value={a.api}>
                  {a.label}
                </option>
              ))}
            </Select>
            <FieldDescription>决定哪些执行器能用它。</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="svc-url">接口地址</FieldLabel>
            <Input id="svc-url" placeholder="https://" spellCheck={false} disabled={added !== undefined} value={draft.baseUrl} onChange={e => setDraft({ ...draft, baseUrl: e.target.value })} />
            <FieldDescription>模型请求和 key 都会发到这个地址。</FieldDescription>
          </Field>
          <Field {...(error === undefined ? {} : { 'data-invalid': true })}>
            <FieldLabel htmlFor="svc-key">API key</FieldLabel>
            <Input id="svc-key" type="password" autoComplete="off" spellCheck={false} value={draft.key} onChange={e => setDraft({ ...draft, key: e.target.value })} />
            {error !== undefined && <FieldError>{error}</FieldError>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button disabled={draft.name.trim() === '' || draft.baseUrl.trim() === '' || saving} onClick={() => void save()}>
            {saving ? '正在保存…' : added !== undefined ? '保存 key' : '添加'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RemoveService({ service, onClose, onRemoved }: { service: ServiceInfo | undefined; onClose: () => void; onRemoved: () => void }) {
  const [error, setError] = useState<string>()
  return (
    <Dialog
      open={service !== undefined}
      onOpenChange={o => {
        if (!o) {
          setError(undefined)
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>删除 {service?.name}</DialogTitle>
        </DialogHeader>
        <p className="m-0 text-sm text-ink-2">它的 key 会一起删除。</p>
        {error !== undefined && <p className="m-0 text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <Button
            variant="destructive"
            onClick={() =>
              void deleteService(service!.id).then(r => {
                if (!r.ok) return setError(r.error)
                onRemoved()
                onClose()
              })
            }
          >
            删除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
