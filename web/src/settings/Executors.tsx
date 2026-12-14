// 设置页「执行器」：一个一行，用哪家的哪个模型、几个角色在用；展开后换模型服务、换默认模型、看在用的角色、自检、设为默认执行器
import { useEffect, useState } from 'react'
import { chooseForExecutor, listExecutorModels, setDefaultExecutor, type ExecutorInfoResponse, type SettingsResponse } from '../api.ts'
import { Alert, AlertDescription, Badge, Button, cn, DisclosureButton, Field, FieldDescription, FieldError, FieldLabel, Input, Select } from '../ui/index.ts'
import { Lead, Section } from './parts.tsx'

/** 选「手填」时的值：不会和真的模型名重名（模型名不含空格） */
const MANUAL = '手填 …'

export function Executors({ data, reload }: { data: SettingsResponse; reload: () => void }) {
  return (
    <Section title="执行器">
      {data.executors.map(ex => (
        <Executor key={ex.name} ex={ex} data={data} reload={reload} />
      ))}
    </Section>
  )
}

/** 不能用的原因：选的服务不在了、没有 key、地址不合规 */
const unusable = (ex: ExecutorInfoResponse, data: SettingsResponse): string | undefined => {
  if (ex.usable) return undefined
  if (ex.serviceError !== undefined) return '选的模型服务不在了'
  const svc = data.services.find(s => s.id === ex.service)
  if (svc?.addressError !== undefined) return `${svc.name} 的接口地址不合规`
  return svc?.key.kind === 'error' ? `${svc.name} 的 key 读不出来` : `${svc?.name ?? '模型服务'} 没有 key`
}

function Executor({ ex, data, reload }: { ex: ExecutorInfoResponse; data: SettingsResponse; reload: () => void }) {
  const [open, setOpen] = useState(false)
  const [models, setModels] = useState<{ list: string[]; error?: string }>()
  const [manual, setManual] = useState<string>()
  const [error, setError] = useState<string>()
  const [defaultError, setDefaultError] = useState<string>()
  const [serviceError, setServiceError] = useState<string>()
  const service = data.services.find(s => s.id === ex.service)
  const usable = data.services.filter(s => s.api === ex.api)
  const why = unusable(ex, data)
  // 展开时用平台保存的 key 列模型；换了服务或 key 之后重新列
  useEffect(() => {
    setModels(undefined)
    if (!open || !ex.usable) return
    let live = true
    void listExecutorModels(ex.name).then(r => live && setModels(r.ok ? { list: r.models } : { list: [], error: r.error }))
    return () => {
      live = false
    }
  }, [open, ex.name, ex.service, ex.usable, service?.key.kind, service?.key.kind === 'saved' ? service.key.updatedAt : undefined])
  const change = async (c: { service?: string | null; model?: string | null }) => {
    const r = await chooseForExecutor(ex.name, c)
    // 换服务的错误写在「模型服务」下面，换模型的写在「默认模型」下面
    ;(c.service !== undefined ? setServiceError : setError)(r.ok ? undefined : r.error)
    if (r.ok) {
      setManual(undefined)
      reload()
    }
  }
  const options = [...new Set([...(models?.list ?? []), ex.model])]
  return (
    <div className="border-t border-line">
      <DisclosureButton open={open} onClick={() => setOpen(!open)}>
        <Lead name={ex.name} badge={ex.isDefault ? <Badge>默认</Badge> : undefined} sub={`${service?.name ?? '没有模型服务'} · ${ex.model}`} />
        {why !== undefined ? <span className="text-sm text-destructive">不能用：{why}</span> : <span className="text-sm text-ink-2">{ex.roles.length} 个角色在用</span>}
      </DisclosureButton>
      <div className="collapsible" data-closed={open ? undefined : ''} inert={!open}>
        <div>
          <div className="flex flex-col gap-6 pt-1 pb-6">
            <div className="flex flex-col gap-4 sm:flex-row">
              <Field className="min-w-0 flex-1" {...(serviceError === undefined ? {} : { 'data-invalid': true })}>
                <FieldLabel htmlFor={`${ex.name}-service`}>模型服务</FieldLabel>
                <Select id={`${ex.name}-service`} value={ex.service ?? ''} onChange={e => void change({ service: e.target.value, model: null })}>
                  {ex.service === undefined && <option value="">（选的服务不在了）</option>}
                  {usable.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                {serviceError !== undefined ? (
                  <FieldError>{serviceError}</FieldError>
                ) : (
                  <FieldDescription>只能用 {data.apis.find(a => a.api === ex.api)?.label ?? ex.api} 接口的模型服务。</FieldDescription>
                )}
              </Field>
              <Field className="min-w-0 flex-1" {...(error === undefined ? {} : { 'data-invalid': true })}>
                <FieldLabel htmlFor={`${ex.name}-model`}>默认模型</FieldLabel>
                {manual === undefined ? (
                  <Select
                    id={`${ex.name}-model`}
                    value={ex.model}
                    onChange={e => (e.target.value === MANUAL ? setManual('') : void change({ model: e.target.value === ex.ownModel ? null : e.target.value }))}
                  >
                    {options.map(m => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                    <option value={MANUAL}>{MANUAL}</option>
                  </Select>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      id={`${ex.name}-model`}
                      className="min-w-0 flex-1 font-mono"
                      spellCheck={false}
                      autoFocus
                      value={manual}
                      aria-invalid={error !== undefined}
                      onChange={e => setManual(e.target.value)}
                    />
                    <Button size="sm" disabled={manual.trim() === ''} onClick={() => void change({ model: manual.trim() })}>
                      保存
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setManual(undefined)
                        setError(undefined)
                      }}
                    >
                      取消
                    </Button>
                  </div>
                )}
                {error !== undefined ? (
                  <FieldError>{error}</FieldError>
                ) : models?.error !== undefined ? (
                  <FieldDescription>列不出模型，可以手填：{models.error}</FieldDescription>
                ) : (
                  <FieldDescription>角色没有另选模型时用它。</FieldDescription>
                )}
              </Field>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm font-medium text-ink">在用的角色</span>
                <a href="#/conventions" className="text-sm text-ink-2 underline decoration-ink-3 underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-ink">
                  到团队约定里改
                </a>
              </div>
              {ex.roles.length === 0 ? (
                <p className="m-0 text-sm text-ink-3">没有角色用它。</p>
              ) : (
                <ul className="m-0 flex list-none flex-col p-0">
                  {ex.roles.map(r => (
                    <li key={r.template} className="flex flex-wrap items-baseline gap-x-4 py-1.5 text-sm">
                      <span className="w-28 flex-none truncate text-ink">{r.template}</span>
                      <span className="min-w-0 flex-1 wrap-anywhere text-ink-3">{r.workflows.length === 0 ? '不在工作流里' : r.workflows.join('、')}</span>
                      <span className="font-mono text-xs text-ink-2">{r.model ?? '默认模型'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-ink">自检</span>
              <ul className="m-0 flex list-none flex-col p-0">
                {ex.health.map(h => (
                  <li key={h.name} className="flex flex-wrap items-baseline gap-x-4 py-1.5 text-sm">
                    <span className="w-40 flex-none truncate text-ink-3">{h.name}</span>
                    <span className={cn('min-w-0 flex-1 wrap-anywhere', h.status === 'ok' ? 'text-ink-2' : 'text-destructive')}>
                      {h.detail}
                      {h.fix !== undefined && h.status !== 'ok' && <span className="flex text-ink-3">怎么修：{h.fix}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {!ex.isDefault && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void setDefaultExecutor(ex.name).then(r => {
                      setDefaultError(r.ok ? undefined : r.error)
                      reload()
                    })
                  }
                >
                  设为默认执行器
                </Button>
                {defaultError !== undefined && (
                  <Alert variant="destructive" className="mt-2">
                    <AlertDescription>{defaultError}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
