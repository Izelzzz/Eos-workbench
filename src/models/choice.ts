// 模型设置怎么生效、怎么改：纯逻辑，不读写文件、不访问网络。
// 执行器以数据（ExecutorInfo）给进来：名字、能接的接口类型、默认的模型服务和模型。这里不认识任何一个执行器。
import { BUILTIN_SERVICES, checkBaseUrl, findService, type ModelApi, type ModelService } from './services.ts'
import { CUSTOM_ID, customCredential, MAX_SERVICES, MODEL_NAME, type CustomService, type ExecutorChoice, type ModelSettings } from './settings.ts'

export type ExecutorInfo = { name: string; api: ModelApi; defaultService: string; defaultModel: string }

type Changed<T = ModelSettings> = { ok: true; settings: T } | { ok: false; error: string }

export const customAsService = (c: CustomService): ModelService => ({ id: c.id, name: c.name, api: c.api, baseUrl: c.baseUrl, credential: customCredential(c.id) })

/** 全部模型服务：内置的在前，添加的在后。 */
export const allServices = (s: ModelSettings): ModelService[] => [...BUILTIN_SERVICES, ...s.services.map(customAsService)]

/** 默认执行器：设置里选的（还登记着时），否则登记的第一个。 */
export const defaultExecutor = (s: ModelSettings, executors: readonly ExecutorInfo[]): string => {
  const chosen = s.defaultExecutor
  if (chosen !== undefined && executors.some(e => e.name === chosen)) return chosen
  const first = executors[0]
  if (first === undefined) throw new Error('没有登记任何执行器')
  return first.name
}

/** 一个执行器现在用哪家模型服务：设置里选的，否则它自己声明的默认那家。选的那家不在了、接口类型对不上时不能用。 */
export const serviceFor = (e: ExecutorInfo, s: ModelSettings): { ok: true; service: ModelService } | { ok: false; error: string } => {
  const id = s.executors[e.name]?.service ?? e.defaultService
  const svc = findService(allServices(s), id)
  if (svc === undefined) return { ok: false, error: `执行器「${e.name}」用的模型服务「${id}」不存在了：在设置页给它另选一家` }
  if (svc.api !== e.api) return { ok: false, error: `执行器「${e.name}」接不了模型服务「${svc.name}」的接口：在设置页给它另选一家` }
  return { ok: true, service: svc }
}

/** 角色没写 model 时用的模型：设置里给这个执行器选的默认模型，否则执行器自己声明的。 */
export const defaultModelFor = (e: ExecutorInfo, s: ModelSettings): string => s.executors[e.name]?.model ?? e.defaultModel

// ---- 改设置：返回新的设置，或者不能改的原因（中文，一句） ----

const find = (executors: readonly ExecutorInfo[], name: string): ExecutorInfo | undefined => executors.find(e => e.name === name)

export const setDefaultExecutor = (s: ModelSettings, name: string, executors: readonly ExecutorInfo[]): Changed => {
  if (find(executors, name) === undefined) return { ok: false, error: `没有名为「${name}」的执行器` }
  return { ok: true, settings: { ...s, defaultExecutor: name } }
}

/** 改一个执行器的选择。service、model 给 null 时恢复成执行器自己的默认值；不给时不动。 */
export const chooseFor = (s: ModelSettings, name: string, change: { service?: string | null; model?: string | null }, executors: readonly ExecutorInfo[]): Changed => {
  const e = find(executors, name)
  if (e === undefined) return { ok: false, error: `没有名为「${name}」的执行器` }
  const next: ExecutorChoice = { ...s.executors[name] }
  if (change.service === null) delete next.service
  else if (change.service !== undefined) {
    const svc = findService(allServices(s), change.service)
    if (svc === undefined) return { ok: false, error: `没有模型服务「${change.service}」` }
    if (svc.api !== e.api) return { ok: false, error: `执行器「${name}」接不了模型服务「${svc.name}」的接口` }
    next.service = change.service
  }
  if (change.model === null) delete next.model
  else if (change.model !== undefined) {
    const model = change.model.trim()
    if (!MODEL_NAME.test(model)) return { ok: false, error: '模型名只能由字母、数字和 . _ : / @ - 组成，以字母或数字开头' }
    next.model = model
  }
  const executorsNext = { ...s.executors }
  if (next.service === undefined && next.model === undefined) delete executorsNext[name]
  else executorsNext[name] = next
  return { ok: true, settings: { ...s, executors: executorsNext } }
}

/** 添加一家模型服务。名字不能和已有的重复；地址只接受 https 或本机 http（和环境变量里的地址一样核对）。 */
export const addService = (s: ModelSettings, p: { id: string; name: string; api: ModelApi; baseUrl: string }): Changed => {
  const name = p.name.trim()
  if (name === '' || name.length > 40) return { ok: false, error: '名字不能为空，最长 40 个字符' }
  if (!CUSTOM_ID.test(p.id)) return { ok: false, error: `模型服务的 id 不对：${p.id}` }
  if (s.services.length >= MAX_SERVICES) return { ok: false, error: `最多添加 ${MAX_SERVICES} 家模型服务` }
  if (p.baseUrl.length > 2048) return { ok: false, error: '接口地址太长' }
  if (allServices(s).some(x => x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `已经有名为「${name}」的模型服务` }
  if (allServices(s).some(x => x.id === p.id)) return { ok: false, error: `已经有 id 为「${p.id}」的模型服务` }
  let baseUrl: string
  try {
    baseUrl = checkBaseUrl(p.baseUrl.trim(), '接口地址')
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
  return { ok: true, settings: { ...s, services: [...s.services, { id: p.id, name, api: p.api, baseUrl }] } }
}

/** 删掉一家添加的服务。内置的删不了；还有执行器选着它时不能删（先给那个执行器另选一家）。 */
export const removeService = (s: ModelSettings, id: string): Changed => {
  if (BUILTIN_SERVICES.some(x => x.id === id)) return { ok: false, error: '平台自带的模型服务不能删除，只能删除它的 key' }
  if (!s.services.some(x => x.id === id)) return { ok: false, error: `没有模型服务「${id}」` }
  const users = Object.entries(s.executors).flatMap(([name, c]) => (c.service === id ? [name] : []))
  if (users.length > 0) return { ok: false, error: `执行器 ${users.map(n => `「${n}」`).join('、')}还在用它：先给它另选一家` }
  return { ok: true, settings: { ...s, services: s.services.filter(x => x.id !== id) } }
}
