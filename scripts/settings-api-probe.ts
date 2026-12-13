// 设置接口的真实探针：起一个真的 Web 服务（临时数据目录），经 HTTP 调设置接口。
// 用真的 DeepSeek 列模型接口测试连接（列模型不调用模型，不花钱）；key 来自环境变量 DEEPSEEK_API_KEY，
// 没有时用占位值（这个开发环境里代理会替请求注入真实 key）。结果写到 <输出目录>/settings-api.json，不含 key。
// 用法：node --import tsx scripts/settings-api-probe.ts <输出目录>（经代理访问外网时加 NODE_USE_ENV_PROXY=1）
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Conventions } from '../src/conventions/conventions.ts'
import { parseMasterKey, type MasterKey } from '../src/credentials/key.ts'
import { Credentials } from '../src/credentials/store.ts'
import { EXECUTORS } from '../src/executor/registry.ts'
import { ModelSettingsStore } from '../src/models/settings.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { createWebServer } from '../src/web/server.ts'
import { settingsApi } from '../src/web/settings.ts'

const out = process.argv[2]
if (out === undefined) throw new Error('用法：settings-api-probe.ts <输出目录>')
const key = process.env.DEEPSEEK_API_KEY ?? 'proxy-injected'
const dir = mkdtempSync(join(tmpdir(), 'eos-settings-probe-'))
mkdirSync(join(dir, 'static'))
writeFileSync(join(dir, 'static', 'index.html'), '<html></html>')
const db = join(dir, 'eos.db')
const store = new Store(db)
const conventions = new Conventions(store)
conventions.seed(Date.now())
const credentials = new Credentials(db, (parseMasterKey(Buffer.alloc(32, 9).toString('base64')) as { key: MasterKey }).key)
const settings = new ModelSettingsStore(db)
const executors = EXECUTORS.map(k => ({ name: k.name, api: k.api, defaultService: k.defaultService, defaultModel: k.defaultModel }))
const api = settingsApi({ credentials, settings, executors, health: () => [], envKeys: new Map(), env: {}, conventions })
const server = createWebServer({
  store,
  supervisor: new Supervisor({ store, executor: {} as never, dataDir: dir }),
  replay: { traceOf: async () => [] },
  staticDir: join(dir, 'static'),
  credentials,
  settings: api,
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const post = async (path: string, body: unknown) => {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) })
  return { status: r.status, body: (await r.json()) as unknown }
}
const steps: { step: string; status: number; body: unknown }[] = []
const record = (step: string, r: { status: number; body: unknown }) => {
  steps.push({ step, ...r })
  return r
}
record('没有 key 时测试连接', await post('/api/settings/test', { service: 'deepseek' }))
record('保存 key', await post('/api/settings/key', { service: 'deepseek', value: key }))
const listed = record('测试连接（真实 DeepSeek 列模型接口）', await post('/api/settings/test', { service: 'deepseek' }))
record('给执行器列模型', await post('/api/settings/models', { executor: executors.find(e => e.api === 'deepseek')!.name }))
record('改默认模型', await post('/api/settings/executor', { executor: executors.find(e => e.api === 'deepseek')!.name, model: 'deepseek-v4-pro' }))
const view = await fetch(`${base}/api/settings`)
const text = await view.text()
steps.push({ step: '总览', status: view.status, body: JSON.parse(text) })
server.close()
credentials.close()
settings.close()
// 临时数据目录里存着 key（用固定的主密钥加密）：用完删掉
rmSync(dir, { recursive: true, force: true })
const report = {
  at: new Date().toISOString(),
  keyInResponses: JSON.stringify(steps).includes(key) && key !== 'proxy-injected',
  listedModels: (listed.body as { ok?: boolean }).ok === true,
  steps,
}
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'settings-api.json'), `${JSON.stringify(report, null, 2)}\n`)
process.stdout.write(`列出模型：${report.listedModels}；响应里有 key：${report.keyInResponses}\n`)
if (!report.listedModels || report.keyInResponses) process.exit(1)
