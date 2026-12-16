// 设置页的接口：模型服务（key 状态、测试连接、列模型、添加和删除）、执行器（用哪家、默认模型、自检、在用的角色）、默认执行器。
// key 只写不读：接口不返回 key 的值，只返回状态（已保存、来自环境变量、没有、读不出来）。
// 执行器只作为数据出现（ExecutorInfo、自检结果），这里不认识任何一个执行器。
import type { Conventions } from '../conventions/conventions.ts'
import type { Credentials } from '../credentials/store.ts'
import { LOCAL_OWNER } from '../credentials/types.ts'
import type { Health } from '../executor/types.ts'
import { addService, allServices, chooseFor, defaultExecutor, defaultModelFor, removeService, serviceFor, setDefaultExecutor, type ExecutorInfo } from '../models/choice.ts'
import { API_LABEL, BUILTIN_SERVICES, findService, keyValue, MODEL_APIS, resolveService, type ModelApi, type ModelService } from '../models/services.ts'
import { newServiceId, type ModelSettings, type ModelSettingsStore } from '../models/settings.ts'
import type { ExecutorUse, KeyStatus, ModelListResponse, ServiceInfo, SettingsActionResponse, SettingsResponse } from './types.ts'

export type SettingsDeps = {
  credentials: Credentials
  settings: ModelSettingsStore
  /** 登记的执行器（作为数据），按登记的顺序。 */
  executors: ExecutorInfo[]
  /** 每个执行器现在的自检（按现在的设置）。 */
  health: () => { name: string; health: Health }[]
  /** 平台启动时从环境变量里取走的 key：变量名 → 值。值只用来测试连接，不返回。 */
  envKeys: ReadonlyMap<string, string | undefined>
  env: NodeJS.ProcessEnv
  conventions: Conventions
  fetch?: typeof fetch
  /** 测试连接、列模型的超时（毫秒）。 */
  timeoutMs?: number
}

/** 列模型的接口：Anthropic 是 <地址>/v1/models（x-api-key）；DeepSeek 是去掉 /anthropic 之后的 <地址>/models（Bearer）。 */
export const modelsEndpoint = (svc: ModelService, baseUrl: string): { url: string; headers: (key: string) => Record<string, string> } => {
  if (svc.api === 'anthropic') return { url: `${baseUrl}/v1/models?limit=1000`, headers: key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }) }
  return { url: `${baseUrl.replace(/\/anthropic$/, '')}/models`, headers: key => ({ authorization: `Bearer ${key}` }) }
}

/** 列模型的回复：{ data: [{ id }] }（两种接口都是这个形状）。认不出时返回 undefined。 */
export const parseModels = (body: unknown): string[] | undefined => {
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return undefined
  const ids = data.flatMap(m => (typeof (m as { id?: unknown })?.id === 'string' ? [(m as { id: string }).id] : []))
  return [...new Set(ids)].sort()
}

const MAX_KEY_BYTES = 4096
const MAX_LIST_BYTES = 2 * 1024 * 1024
const MAX_MODELS = 500

/** 边读边数字节：超过上限就停下（分块传输的回复没有 content-length），返回 undefined。 */
export const readCapped = async (res: Response, max: number): Promise<string | undefined> => {
  if (res.body === null) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        await reader.cancel().catch(() => undefined)
        return undefined
      }
      chunks.push(value)
    }
  } catch {
    return ''
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** 连不上时说原因的类别（例如 ENOTFOUND、超时），不带原始文字。 */
const connectError = (e: unknown): string => {
  const err = e as { name?: string; cause?: { code?: unknown } }
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return '超时'
  const code = err.cause?.code
  return typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : '网络错误'
}

export const settingsApi = (d: SettingsDeps) => {
  const read = (): ModelSettings => d.settings.read().settings
  const state = (svc: ModelService) => resolveService(svc, { credentials: d.credentials, envKeys: d.envKeys, env: d.env })

  const keyStatus = (svc: ModelService): KeyStatus => {
    const k = state(svc).key
    if (k.source === 'credentials') {
      const info = d.credentials.list(LOCAL_OWNER).find(i => i.name === svc.credential)
      return { kind: 'saved', ...(info === undefined ? {} : { createdAt: info.createdAt, updatedAt: info.updatedAt }) }
    }
    if (k.source === 'env') return { kind: 'env', name: svc.keyEnv! }
    if (k.source === 'error') return { kind: 'error', error: k.error }
    return { kind: 'none' }
  }

  /** 每个 Agent 模板用哪个执行器、哪个模型，在哪些工作流里用。模板没写执行器时：只写了 model 的用登记的第一个，否则用默认执行器。 */
  const uses = (s: ModelSettings): ExecutorUse[] => {
    const lookup = d.conventions.lookup()
    const def = defaultExecutor(s, d.executors)
    const first = d.executors[0]!.name
    const workflows = new Map<string, string[]>()
    for (const w of d.conventions.list('workflow')) {
      const r = d.conventions.resolve(w.name)
      if (!r.ok) continue
      for (const role of Object.values(r.workflow.roles)) if (role.template !== undefined) workflows.set(role.template.name, [...new Set([...(workflows.get(role.template.name) ?? []), w.name])])
    }
    return d.conventions.list('template').flatMap(row => {
      const t = lookup(row.name)?.template
      if (t === undefined) return []
      const executor = t.executor ?? (t.model !== undefined ? first : def)
      return [
        { template: row.name, executor, ...(t.executor === undefined ? { inherited: true } : {}), ...(t.model === undefined ? {} : { model: t.model }), workflows: workflows.get(row.name) ?? [] },
      ]
    })
  }

  const get = (): SettingsResponse => {
    const r = d.settings.read()
    const s = r.settings
    const services = allServices(s)
    const health = new Map(d.health().map(h => [h.name, h.health]))
    const used = uses(s)
    const def = defaultExecutor(s, d.executors)
    const serviceInfo = (svc: ModelService): ServiceInfo => {
      const st = state(svc)
      return {
        id: svc.id,
        name: svc.name,
        api: svc.api,
        apiLabel: API_LABEL[svc.api],
        baseUrl: st.address.kind === 'ok' ? st.address.url : svc.baseUrl,
        ...(st.address.kind === 'ok' && st.address.env !== undefined ? { baseUrlEnv: st.address.env } : {}),
        ...(st.address.kind === 'invalid' ? { addressError: st.address.error } : {}),
        builtin: BUILTIN_SERVICES.some(b => b.id === svc.id),
        key: keyStatus(svc),
        usedBy: d.executors
          .filter(e => {
            const c = serviceFor(e, s)
            return c.ok && c.service.id === svc.id
          })
          .map(e => e.name),
      }
    }
    return {
      ...(r.error === undefined ? {} : { error: r.error }),
      apis: MODEL_APIS.map(api => ({ api, label: API_LABEL[api] })),
      services: services.map(serviceInfo),
      defaultExecutor: def,
      executors: d.executors.map(e => {
        const c = serviceFor(e, s)
        const svcKey = c.ok ? keyStatus(c.service) : undefined
        const usable = c.ok && svcKey !== undefined && (svcKey.kind === 'saved' || svcKey.kind === 'env') && state(c.service).address.kind === 'ok'
        return {
          name: e.name,
          api: e.api,
          ...(c.ok ? { service: c.service.id } : { serviceError: c.error }),
          model: defaultModelFor(e, s),
          ownModel: e.defaultModel,
          isDefault: e.name === def,
          usable,
          health: health.get(e.name)?.items ?? [],
          roles: used.filter(u => u.executor === e.name),
        }
      }),
    }
  }

  /** 用这家服务的 key 列模型：同时就是测试连接。 */
  const listModels = async (svc: ModelService): Promise<ModelListResponse> => {
    const st = state(svc)
    if (st.address.kind === 'invalid') return { ok: false, error: st.address.error }
    let key: string
    try {
      key = keyValue(st)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
    const ep = modelsEndpoint(svc, st.address.url)
    let res: Response
    try {
      res = await (d.fetch ?? fetch)(ep.url, { headers: ep.headers(key), redirect: 'error', signal: AbortSignal.timeout(d.timeoutMs ?? 15_000) })
    } catch (e) {
      // 不带原始的错误文字：请求头里有 key，fetch 的有些报错会原样带上请求头的值
      return { ok: false, error: `连不上 ${new URL(ep.url).host}：${connectError(e)}` }
    }
    const drop = () => void res.body?.cancel().catch(() => undefined)
    if (res.status === 401 || res.status === 403) return (drop(), { ok: false, error: `${svc.name} 拒绝了这个 key（HTTP ${res.status}）：换一个有效的 key` })
    // 只有「没有这个接口」算连上了：地址写错、服务出错、限流都算失败
    if (res.status === 404 || res.status === 405)
      return (drop(), { ok: false, error: `${svc.name} 没有模型列表接口（HTTP ${res.status}）：key 能不能用要在调用时才知道，模型名要手填`, connected: true })
    if (!res.ok) return (drop(), { ok: false, error: `${svc.name} 的模型列表接口返回 HTTP ${res.status}` })
    if (Number(res.headers.get('content-length') ?? 0) > MAX_LIST_BYTES) return (drop(), { ok: false, error: `${svc.name} 的模型列表太大`, connected: true })
    const text = await readCapped(res, MAX_LIST_BYTES)
    if (text === undefined) return { ok: false, error: `${svc.name} 的模型列表太大`, connected: true }
    let models: string[] | undefined
    try {
      models = parseModels(JSON.parse(text))
    } catch {
      models = undefined
    }
    return models === undefined ? { ok: false, error: `${svc.name} 的模型列表认不出来：连接正常，可以手填模型名`, connected: true } : { ok: true, models: models.slice(0, MAX_MODELS) }
  }

  const str = (body: Record<string, unknown>, k: string): string | undefined => (typeof body[k] === 'string' ? (body[k] as string) : undefined)
  const nullable = (body: Record<string, unknown>, k: string): string | null | undefined => (body[k] === null ? null : str(body, k))
  const changed = (r: { ok: true } | { ok: false; error: string }): [number, SettingsActionResponse] => (r.ok ? [200, { ok: true }] : [400, { ok: false, error: r.error }])
  const serviceById = (id: string | undefined): ModelService | undefined => (id === undefined ? undefined : findService(allServices(read()), id))
  /** key 的格式：不空、不超长、没有空白和控制字符。不合格时返回原因。 */
  const badKey = (value: string | undefined): string | undefined =>
    value === undefined || value === '' ? '需要 key' : Buffer.byteLength(value) > MAX_KEY_BYTES ? 'key 太长' : /[\s\p{Cc}]/u.test(value) ? 'key 里不能有空白和控制字符' : undefined

  /** 写接口。不是设置的接口时 undefined。 */
  const post = async (path: string, body: Record<string, unknown>): Promise<[number, unknown] | undefined> => {
    switch (path) {
      case '/api/settings/default': {
        const name = str(body, 'executor')
        if (name === undefined) return [400, { ok: false, error: '需要 executor' }]
        return changed(d.settings.update(s => setDefaultExecutor(s, name, d.executors)))
      }
      case '/api/settings/executor': {
        const name = str(body, 'executor')
        if (name === undefined) return [400, { ok: false, error: '需要 executor' }]
        const service = nullable(body, 'service')
        const model = nullable(body, 'model')
        return changed(d.settings.update(s => chooseFor(s, name, { ...(service === undefined ? {} : { service }), ...(model === undefined ? {} : { model }) }, d.executors)))
      }
      case '/api/settings/service': {
        const name = str(body, 'name')
        const api = str(body, 'api')
        const baseUrl = str(body, 'baseUrl')
        const key = str(body, 'key')?.trim()
        if (name === undefined || baseUrl === undefined || !(MODEL_APIS as readonly string[]).includes(api ?? ''))
          return [400, { ok: false, error: `需要 name、baseUrl 和 api（${MODEL_APIS.join('、')}）` }]
        // 服务和它的 key 一起加：不会留下一家没有 key 的服务
        const keyError = badKey(key)
        if (keyError !== undefined) return [400, { ok: false, error: keyError }]
        if (!d.credentials.usable) return [409, { ok: false, error: '平台加密凭据用的密钥用不了，存不了 key' }]
        const id = newServiceId()
        const r = d.settings.update(s => addService(s, { id, name, api: api as ModelApi, baseUrl }))
        if (!r.ok) return [400, { ok: false, error: r.error }]
        const saved = d.credentials.put(LOCAL_OWNER, serviceById(id)!.credential, 'api-key', key!)
        if (saved.ok) return [200, { ok: true, id }]
        d.settings.update(s => removeService(s, id))
        return [400, { ok: false, error: `key 没有保存，没有添加这家服务：${saved.error}` }]
      }
      case '/api/settings/service/delete': {
        const id = str(body, 'id')
        if (id === undefined) return [400, { ok: false, error: '需要 id' }]
        const svc = serviceById(id)
        const r = d.settings.update(s => removeService(s, id))
        // 删掉服务的同时删掉它的 key：留着的 key 没有服务能用到
        if (r.ok && svc !== undefined) d.credentials.delete(LOCAL_OWNER, svc.credential)
        return changed(r)
      }
      case '/api/settings/key': {
        const svc = serviceById(str(body, 'service'))
        const value = str(body, 'value')?.trim()
        if (svc === undefined) return [404, { ok: false, error: '没有这家模型服务' }]
        const keyError = badKey(value)
        if (keyError !== undefined) return [400, { ok: false, error: keyError }]
        const r = d.credentials.put(LOCAL_OWNER, svc.credential, 'api-key', value!)
        return r.ok ? [200, { ok: true }] : [d.credentials.usable ? 400 : 409, r]
      }
      case '/api/settings/key/delete': {
        const svc = serviceById(str(body, 'service'))
        if (svc === undefined) return [404, { ok: false, error: '没有这家模型服务' }]
        return d.credentials.delete(LOCAL_OWNER, svc.credential) ? [200, { ok: true }] : [404, { ok: false, error: '凭据存储里没有这家的 key' }]
      }
      case '/api/settings/models':
        return modelsFor(str(body, 'executor') ?? '')
      case '/api/settings/test': {
        const svc = serviceById(str(body, 'service'))
        if (svc === undefined) return [404, { ok: false, error: '没有这家模型服务' }]
        return [200, await listModels(svc)]
      }
      default:
        return undefined
    }
  }

  /** 一个执行器现在用的服务能用的模型（给模型下拉用）。 */
  const modelsFor = async (executor: string): Promise<[number, ModelListResponse]> => {
    const e = d.executors.find(x => x.name === executor)
    if (e === undefined) return [404, { ok: false, error: `没有名为「${executor}」的执行器` }]
    const c = serviceFor(e, read())
    if (!c.ok) return [200, { ok: false, error: c.error }]
    return [200, await listModels(c.service)]
  }

  return { get, post, modelsFor }
}

export type SettingsApi = ReturnType<typeof settingsApi>
