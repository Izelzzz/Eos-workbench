// 模型服务：一家模型接口的名字、接口类型、地址和 key。执行器只声明自己能用哪种接口类型，用哪家由平台定，
// key 和地址由平台按这里的定义解析后交给执行器（见 src/executor/types.ts 的 ExecutorContext.service）。
// 这里是纯逻辑：不读写文件、不访问网络；凭据存储和启动时的环境变量由调用方传进来。
import { resolveModelKey, type ModelKey } from '../credentials/model-key.ts'
import type { Credentials } from '../credentials/store.ts'

/**
 * 接口类型：模型服务说哪种接口，执行器能接哪种。
 * - deepseek：DeepSeek 的接口（Anthropic 消息格式的那一套，地址默认 https://api.deepseek.com/anthropic）；
 * - anthropic：Anthropic 的消息接口（POST <地址>/v1/messages）。
 */
export type ModelApi = 'deepseek' | 'anthropic'

export const MODEL_APIS: readonly ModelApi[] = ['deepseek', 'anthropic']

/** 接口类型在页面和自检里的叫法。 */
export const API_LABEL: Record<ModelApi, string> = { deepseek: 'DeepSeek', anthropic: 'Anthropic' }

/**
 * 一家模型服务的定义。
 * credential：key 在凭据存储里的名字；keyEnv：凭据存储里没有时，用平台启动时这个环境变量的值（启动时取走，见 takeKeyEnv）。
 * baseUrl：默认的接口地址；baseUrlEnv：设置了这个环境变量时改用它的值（部署时指向网关、CI 指向本机的假模型）。
 */
export type ModelService = {
  id: string
  name: string
  api: ModelApi
  baseUrl: string
  credential: string
  keyEnv?: string
  baseUrlEnv?: string
}

/** 平台自带的两家。key 的凭据名和环境变量名沿用拆分前的（deepseek / DEEPSEEK_API_KEY，anthropic / ANTHROPIC_API_KEY），已经存的 key 不用重新录入。 */
export const BUILTIN_SERVICES: readonly ModelService[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    api: 'deepseek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    credential: 'deepseek',
    keyEnv: 'DEEPSEEK_API_KEY',
    baseUrlEnv: 'EOS_MODEL_BASE_URL',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    credential: 'anthropic',
    keyEnv: 'ANTHROPIC_API_KEY',
    baseUrlEnv: 'EOS_ANTHROPIC_BASE_URL',
  },
]

const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]']

/**
 * 核对一个接口地址：只接受 https，或者发往本机的 http（CI 的确定性 E2E 连本机的假模型）；不带用户名和密码。
 * 返回去掉结尾斜杠的地址。label 是报错里怎么称呼它（例如环境变量名）；报错里不带原始地址：地址里可能写了用户名和密码。
 */
export const checkBaseUrl = (raw: string, label: string): string => {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${label} 不是合法的地址`)
  }
  if (url.username !== '' || url.password !== '') throw new Error(`${label} 里不能带用户名和密码`)
  // 执行器在地址后面接路径（<地址>/v1/messages）：带查询或片段时会拼出错的地址。
  // 只写一个 ?（或 #）时 search 和 hash 是空的，href 里仍然留着它，所以查 href
  if (url.href.includes('?') || url.href.includes('#')) throw new Error(`${label} 里不能带查询参数（?）或片段（#）`)
  const loopback = LOOPBACK.includes(url.hostname)
  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url.href.replace(/\/$/, '')
  throw new Error(`${label} 只能是 https 地址，或者本机的 http 地址（现在是 ${url.protocol}//${url.host}）`)
}

/** 一家服务现在的接口地址：默认的、环境变量给的，或者环境变量的值不合法（这时不能用，不悄悄退回默认地址）。 */
/** 环境变量不合法时 invalid 带 env；选的服务不在了这类不是环境变量造成的，没有 env。 */
export type ServiceAddress = { kind: 'ok'; url: string; env?: string } | { kind: 'invalid'; env?: string; error: string }

export const serviceAddress = (s: ModelService, env: NodeJS.ProcessEnv): ServiceAddress => {
  const raw = s.baseUrlEnv === undefined ? '' : (env[s.baseUrlEnv] ?? '')
  if (s.baseUrlEnv === undefined || raw === '') return { kind: 'ok', url: s.baseUrl }
  try {
    return { kind: 'ok', url: checkBaseUrl(raw, s.baseUrlEnv), env: s.baseUrlEnv }
  } catch (e) {
    return { kind: 'invalid', env: s.baseUrlEnv, error: (e as Error).message }
  }
}

/** 交给执行器的一家服务：定义、现在的地址、key 的来源和值（每次取都重新解析）。 */
export type ServiceState = { service: ModelService; address: ServiceAddress; key: ModelKey }

/** 地址的事实（不含 key，给自检看）：主机、路径、是否本机、是不是这家的默认主机。 */
export type AddressFacts = { kind: 'ok'; host: string; path: string; loopback: boolean; official: boolean; env?: string } | { kind: 'invalid'; env?: string; error: string }

export const addressFacts = (s: ModelService, a: ServiceAddress): AddressFacts => {
  if (a.kind === 'invalid') return a
  const u = new URL(a.url)
  return {
    kind: 'ok',
    host: u.host,
    path: u.pathname,
    loopback: LOOPBACK.includes(u.hostname),
    official: u.host === new URL(s.baseUrl).host,
    ...(a.env === undefined ? {} : { env: a.env }),
  }
}

export const findService = (services: readonly ModelService[], id: string): ModelService | undefined => services.find(s => s.id === id)

/** 平台启动时要从环境变量里取走的 key 变量名（去掉重复的）。 */
export const keyEnvs = (services: readonly ModelService[] = BUILTIN_SERVICES): string[] => [...new Set(services.flatMap(s => (s.keyEnv === undefined ? [] : [s.keyEnv])))]

/** 取用一家服务的 key：取不到时的报错说清楚 key 该放在哪。 */
export const keyValue = (st: ServiceState): string => {
  const { key, service: s } = st
  if (key.source === 'credentials' || key.source === 'env') return key.value
  if (key.source === 'error') throw new Error(`${s.name} 的 API key 读不出来：${key.error}`)
  throw new Error(`没有可用的 ${s.name} API key：凭据存储里没有 ${s.credential}${s.keyEnv === undefined ? '' : `，也没有设置 ${s.keyEnv}`}`)
}

/** 取用一家服务的地址：地址不合法时报错（不悄悄退回默认地址）。 */
export const addressValue = (st: ServiceState): string => {
  if (st.address.kind === 'invalid') throw new Error(st.address.error)
  return st.address.url
}

/**
 * 解析一家服务现在的状态：地址按定义和环境变量；key 先读凭据存储里 credential 那条，没有才用启动时取走的环境变量的值
 * （envKeys：变量名 → 值，见 takeKeyEnv）。凭据存储里有但读不出来时不退回环境变量（ADR-005「模型 key 的来源」）。
 */
export const resolveService = (s: ModelService, o: { credentials: Credentials | undefined; envKeys: ReadonlyMap<string, string | undefined>; env: NodeJS.ProcessEnv }): ServiceState => ({
  service: s,
  address: serviceAddress(s, o.env),
  key: resolveModelKey(o.credentials, s.credential, s.keyEnv === undefined ? undefined : o.envKeys.get(s.keyEnv)),
})
