// 执行器自检里模型服务的两项：key 有没有、从哪来；接口地址指向哪。各执行器共用，只看事实，不带 key 的值。
import type { ModelKey } from '../credentials/model-key.ts'
import { addressFacts, type AddressFacts, type ServiceState } from '../models/services.ts'
import type { HealthItem } from './types.ts'

/** 自检看的模型服务的事实：没有 key 的值。 */
export type ServiceFacts = {
  name: string
  credential: string
  keyEnv?: string
  key: { source: 'credentials' | 'env' | 'missing' } | { source: 'error'; error: string }
  address: AddressFacts
  credentialsUsable: boolean
}

const keySource = (k: ModelKey): ServiceFacts['key'] => (k.source === 'credentials' || k.source === 'env' ? { source: k.source } : k)

export const serviceFacts = (st: ServiceState, credentialsUsable: boolean): ServiceFacts => ({
  name: st.service.name,
  credential: st.service.credential,
  ...(st.service.keyEnv === undefined ? {} : { keyEnv: st.service.keyEnv }),
  key: keySource(st.key),
  address: addressFacts(st.service, st.address),
  credentialsUsable,
})

/**
 * strict：没准备好时拦下平台启动（fail），默认执行器用它；否则只在 eos doctor 里提示（warn），用它的角色在调用时报错。
 * who：报错里怎么称呼用这家服务的执行器（例如「claude-code 执行器」）。
 */
export const serviceItems = (f: ServiceFacts, o: { strict: boolean; who: string }): HealthItem[] => {
  const name = `${f.name} API key`
  const envText = f.keyEnv === undefined ? '' : `，也没有设置环境变量 ${f.keyEnv}`
  const bad = (detail: string, fix: string): HealthItem => (o.strict ? { name, status: 'fail', detail, fix } : { name, status: 'warn', detail, fix, doctorOnly: true })
  const addFix = `在 Web 的「凭据」页添加名为 ${f.credential}、类型为「模型 API key」的凭据${f.keyEnv === undefined ? '' : `；或在启动平台的环境里设置 ${f.keyEnv}=<你的 key>`}`
  const items: HealthItem[] = []
  switch (f.key.source) {
    case 'credentials':
      items.push({ name, status: 'ok', detail: `来自凭据存储（凭据 ${f.credential}）` })
      break
    case 'env':
      items.push({ name, status: 'ok', detail: `来自环境变量 ${f.keyEnv}（凭据存储里没有 ${f.credential}）` })
      break
    case 'missing':
      // 平台的密钥用不了时凭据存储存不进凭据：说清楚为什么里面没有，免得以为是存了没读到
      items.push(
        bad(
          (f.credentialsUsable
            ? `凭据存储里没有 ${f.credential}${envText}`
            : `凭据存储里没有 ${f.credential}：平台加密凭据用的密钥用不了（见「凭据主密钥」一项），凭据存储存不进凭据${envText.replace(/^，/, '；')}`) + (o.strict ? '' : `：用${o.who}的角色跑不起来`),
          addFix,
        ),
      )
      break
    case 'error':
      items.push(bad(`凭据存储里的 ${f.credential} 读不出来：${f.key.error}`, `修好或删掉这条凭据后重新录入${f.keyEnv === undefined ? '' : `；删掉后会改用环境变量 ${f.keyEnv}`}`))
  }
  items.push(...addressItems(f, o.strict))
  return items
}

/** 接口地址：只在用环境变量改过地址时列出。设成别的主机时，模型请求和 key 都会发到那里，部署时误设或被人改了要能马上看到。 */
const addressItems = (f: ServiceFacts, strict: boolean): HealthItem[] => {
  const name = `${f.name} 接口地址`
  const a = f.address
  if (a.kind === 'invalid') return [{ name, status: 'fail', detail: a.error, fix: `改正环境变量 ${a.env}（https 地址，或本机的 http 地址，不带用户名和密码）；用官方接口时删掉它` }]
  if (a.env === undefined) return []
  if (a.official) return [{ name, status: 'ok', detail: `${a.env} 指向官方接口 ${a.host}${a.path}` }]
  // 本机地址（CI 的假模型、本机的网关）：key 不出这台机器，只在 eos doctor 里提示，免得每次启动都打印、让人习惯忽略提示
  if (a.loopback)
    return [{ name, status: 'warn', detail: `${a.env} 指向本机的 ${a.host}${a.path}：模型请求和模型 key 会发给本机上的这个服务`, fix: '确认它是你在本机运行的模型网关或测试服务', doctorOnly: true }]
  return [
    {
      name,
      status: 'warn',
      detail: `${a.env} 指向 ${a.host}，不是官方接口：模型请求和模型 key 都会发到这台主机`,
      fix: `确认这是你信任的模型网关；不需要时删掉 ${a.env}，改用官方接口`,
      ...(strict ? {} : { doctorOnly: true as const }),
    },
  ]
}
