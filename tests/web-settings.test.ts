import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { Conventions } from '../src/conventions/conventions.ts'
import { parseMasterKey, type MasterKey } from '../src/credentials/key.ts'
import { Credentials } from '../src/credentials/store.ts'
import { LOCAL_OWNER } from '../src/credentials/types.ts'
import type { ExecutorInfo } from '../src/models/choice.ts'
import { ModelSettingsStore } from '../src/models/settings.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { createWebServer } from '../src/web/server.ts'
import { modelsEndpoint, parseModels, readCapped, settingsApi } from '../src/web/settings.ts'
import type { ModelListResponse, SettingsResponse } from '../src/web/types.ts'
import { FakeExecutor } from './fake-executor.ts'

const KEY = (parseMasterKey(Buffer.alloc(32, 7).toString('base64')) as { key: MasterKey }).key
const INFO: ExecutorInfo[] = [
  { name: 'x', api: 'deepseek', defaultService: 'deepseek', defaultModel: 'x-default' },
  { name: 'y', api: 'anthropic', defaultService: 'anthropic', defaultModel: 'y-default' },
]
const STORED = 'sk-stored-secret-value-0001'
const ENV_KEY = 'sk-env-secret-value-0002'

type Seen = { url: string; headers: Record<string, string> }

const serve = async (reply: (url: string) => Response = () => Response.json({ data: [{ id: 'm-b' }, { id: 'm-a' }] }), key: MasterKey | null = KEY) => {
  const dir = mkdtempSync(join(import.meta.dirname, '..', 'node_modules', '.eos-settings-'))
  mkdirSync(join(dir, 'static'))
  writeFileSync(join(dir, 'static', 'index.html'), '<html>eos</html>')
  const db = join(dir, 'eos.db')
  const store = new Store(db)
  const conventions = new Conventions(store)
  conventions.seed(1)
  const credentials = new Credentials(db, key ?? undefined)
  const settings = new ModelSettingsStore(db)
  const seen: Seen[] = []
  const api = settingsApi({
    credentials,
    settings,
    executors: INFO,
    health: () => INFO.map(e => ({ name: e.name, health: { items: [{ name: `${e.name} 安装`, status: 'ok', detail: '在' }], sandboxed: true } })),
    envKeys: new Map([['ANTHROPIC_API_KEY', ENV_KEY]]),
    env: {},
    conventions,
    fetch: (async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, headers: init.headers })
      return reply(url)
    }) as never,
  })
  const supervisor = new Supervisor({ store, executor: new FakeExecutor(async () => '好'), dataDir: dir, pollMs: 5 })
  const server = createWebServer({ store, supervisor, replay: { traceOf: async () => [] }, staticDir: join(dir, 'static'), credentials, settings: api })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const get = async <T>(path: string): Promise<{ status: number; text: string; body: T }> => {
    const r = await fetch(`${base}${path}`)
    const text = await r.text()
    return { status: r.status, text, body: JSON.parse(text) as T }
  }
  const post = async <T = { ok: boolean; error?: string; id?: string }>(path: string, body: unknown, origin = base): Promise<{ status: number; text: string; body: T }> => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    const text = await r.text()
    return { status: r.status, text, body: JSON.parse(text) as T }
  }
  return { base, credentials, settings, seen, get, post, close: () => new Promise(r => server.close(() => (credentials.close(), settings.close(), r(undefined)))) }
}

test('设置的总览：内置的两家、key 的三种状态（不带值）、默认执行器、每个执行器的服务和默认模型、在用的模板', async () => {
  const s = await serve()
  try {
    assert.ok(s.credentials.put(LOCAL_OWNER, 'deepseek', 'api-key', STORED).ok)
    const { body, text } = await s.get<SettingsResponse>('/api/settings')
    assert.ok(!text.includes(STORED) && !text.includes(ENV_KEY), '接口不返回 key 的值')
    assert.deepEqual(
      body.services.map(x => [x.id, x.key.kind, x.builtin, x.usedBy]),
      [
        ['deepseek', 'saved', true, ['x']],
        ['anthropic', 'env', true, ['y']],
      ],
    )
    assert.deepEqual(body.services[1]!.key, { kind: 'env', name: 'ANTHROPIC_API_KEY' })
    assert.equal(body.defaultExecutor, 'x')
    assert.deepEqual(
      body.executors.map(e => [e.name, e.service, e.model, e.isDefault, e.usable]),
      [
        ['x', 'deepseek', 'x-default', true, true],
        ['y', 'anthropic', 'y-default', false, true],
      ],
    )
    // 内置的模板都没写执行器：跟着默认执行器，列出在哪些工作流里用
    const roles = body.executors[0]!.roles
    assert.ok(roles.length > 0 && roles.every(r => r.inherited === true))
    assert.ok(roles.some(r => r.workflows.length > 0))
    assert.deepEqual(body.executors[1]!.roles, [])
  } finally {
    await s.close()
  }
})

test('填写、更换、删除 key：存进凭据存储，接口不回显；删掉后退回环境变量或没有 key', async () => {
  const s = await serve()
  try {
    const saved = await s.post('/api/settings/key', { service: 'anthropic', value: ` ${STORED} ` })
    assert.deepEqual(saved.body, { ok: true })
    assert.ok(!saved.text.includes(STORED))
    const got = s.credentials.get(LOCAL_OWNER, 'anthropic')
    assert.deepEqual(got, { kind: 'ok', value: STORED }, '去掉首尾空白后保存')
    const after = (await s.get<SettingsResponse>('/api/settings')).body
    assert.equal(after.services.find(x => x.id === 'anthropic')!.key.kind, 'saved')
    assert.equal((await s.post('/api/settings/key', { service: 'anthropic', value: 'a b' })).status, 400)
    assert.equal((await s.post('/api/settings/key', { service: 'nope', value: 'k' })).status, 404)
    assert.deepEqual((await s.post('/api/settings/key/delete', { service: 'anthropic' })).body, { ok: true })
    assert.equal((await s.get<SettingsResponse>('/api/settings')).body.services.find(x => x.id === 'anthropic')!.key.kind, 'env')
    assert.equal((await s.post('/api/settings/key/delete', { service: 'deepseek' })).status, 404)
  } finally {
    await s.close()
  }
})

test('测试连接：按接口类型列模型，用平台持有的 key；key 被拒绝、连不上时说清楚，报错里不带 key', async () => {
  const s = await serve(url => (new URL(url).host === 'api.anthropic.com' ? new Response('{}', { status: 401 }) : Response.json({ data: [{ id: 'm-b' }, { id: 'm-a' }, { id: 'm-a' }] })))
  try {
    assert.ok(s.credentials.put(LOCAL_OWNER, 'deepseek', 'api-key', STORED).ok)
    const ok = await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })
    assert.deepEqual(ok.body, { ok: true, models: ['m-a', 'm-b'] })
    assert.deepEqual(s.seen[0], { url: 'https://api.deepseek.com/models', headers: { authorization: `Bearer ${STORED}` } })
    const denied = await s.post<ModelListResponse>('/api/settings/test', { service: 'anthropic' })
    assert.equal(denied.body.ok, false)
    assert.match(denied.text, /Anthropic 拒绝了这个 key（HTTP 401）/)
    assert.ok(!denied.text.includes(ENV_KEY))
    assert.deepEqual(s.seen[1], { url: 'https://api.anthropic.com/v1/models?limit=1000', headers: { 'x-api-key': ENV_KEY, 'anthropic-version': '2023-06-01' } })
    // 执行器的模型下拉：按它现在用的服务列
    assert.deepEqual((await s.post<ModelListResponse>('/api/settings/models', { executor: 'x' })).body, { ok: true, models: ['m-a', 'm-b'] })
    assert.equal((await s.post<ModelListResponse>('/api/settings/models', { executor: 'nope' })).status, 404)
    assert.equal((await s.post('/api/settings/models', { executor: 'x' }, 'https://evil.example')).status, 403, '用平台的 key 发请求的接口都要同源')
  } finally {
    await s.close()
  }
})

test('没有 key 时测试连接不发请求；列不出模型时说连接正常、可以手填', async () => {
  const s = await serve(() => new Response('not json', { status: 200 }))
  try {
    const none = await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })
    assert.match(none.text, /没有可用的 DeepSeek API key/)
    assert.equal(s.seen.length, 0)
    assert.ok(s.credentials.put(LOCAL_OWNER, 'deepseek', 'api-key', STORED).ok)
    const odd = await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })
    assert.deepEqual(odd.body, { ok: false, error: 'DeepSeek 的模型列表认不出来：连接正常，可以手填模型名', connected: true })
  } finally {
    await s.close()
  }
})

test('添加模型服务、给执行器选它和默认模型、设默认执行器；接口类型、地址、在用时删除都核对；删服务同时删它的 key', async () => {
  const s = await serve()
  try {
    assert.equal((await s.post('/api/settings/service', { name: '网关', api: 'deepseek', baseUrl: 'http://gw.example/anthropic', key: STORED })).status, 400)
    assert.equal((await s.post('/api/settings/service', { name: '网关', api: 'openai', baseUrl: 'https://gw.example', key: STORED })).status, 400)
    // key 必填：没有 key、key 不合格时不添加，不会留下一家没有 key 的服务
    assert.match((await s.post('/api/settings/service', { name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/anthropic' })).text, /需要 key/)
    assert.match((await s.post('/api/settings/service', { name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/anthropic', key: 'a b' })).text, /空白/)
    assert.equal((await s.get<SettingsResponse>('/api/settings')).body.services.length, 2)
    const added = await s.post('/api/settings/service', { name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/anthropic', key: STORED })
    assert.equal(added.body.ok, true)
    const id = added.body.id!
    const fresh = (await s.get<SettingsResponse>('/api/settings')).body.services.find(x => x.id === id)!.key
    assert.ok(fresh.kind === 'saved' && fresh.createdAt !== undefined && fresh.createdAt === fresh.updatedAt, '新加的 key 有添加时间，没改过')
    assert.deepEqual((await s.post('/api/settings/key', { service: id, value: `${STORED}-2` })).body, { ok: true })
    const changed = (await s.get<SettingsResponse>('/api/settings')).body.services.find(x => x.id === id)!.key
    assert.ok(changed.kind === 'saved' && changed.createdAt === fresh.createdAt, '换 key 不改添加时间')
    assert.match((await s.post('/api/settings/executor', { executor: 'y', service: id })).text, /接不了模型服务「网关」的接口/)
    assert.deepEqual((await s.post('/api/settings/executor', { executor: 'x', service: id, model: 'gw-model' })).body, { ok: true })
    assert.deepEqual((await s.post('/api/settings/default', { executor: 'y' })).body, { ok: true })
    assert.equal((await s.post('/api/settings/default', { executor: 'z' })).status, 400)
    const view = (await s.get<SettingsResponse>('/api/settings')).body
    assert.deepEqual(
      view.executors.map(e => [e.name, e.service, e.model, e.isDefault]),
      [
        ['x', id, 'gw-model', false],
        ['y', 'anthropic', 'y-default', true],
      ],
    )
    const svc = view.services.find(x => x.id === id)!
    assert.deepEqual([svc.name, svc.apiLabel, svc.baseUrl, svc.builtin, svc.key.kind], ['网关', 'DeepSeek', 'https://gw.example/anthropic', false, 'saved'])
    assert.match((await s.post('/api/settings/service/delete', { id })).text, /还在用它/)
    assert.equal((await s.post('/api/settings/service/delete', { id: 'deepseek' })).status, 400)
    assert.deepEqual((await s.post('/api/settings/executor', { executor: 'x', service: null, model: null })).body, { ok: true })
    assert.deepEqual((await s.post('/api/settings/service/delete', { id })).body, { ok: true })
    assert.equal(
      s.credentials.list(LOCAL_OWNER).some(c => c.name.startsWith('model-service.')),
      false,
      '服务删了，key 也删了',
    )
  } finally {
    await s.close()
  }
})

test('设置的写接口和别的写接口一样只接受本页面发来的 JSON；不认识的路径 404', async () => {
  const s = await serve()
  try {
    assert.equal((await s.post('/api/settings/default', { executor: 'y' }, 'https://evil.example')).status, 403)
    assert.equal((await s.post('/api/settings/key', { service: 'deepseek', value: STORED }, 'https://evil.example')).status, 403)
    assert.equal(s.credentials.list(LOCAL_OWNER).length, 0)
    assert.equal((await s.post('/api/settings/nope', {})).status, 404)
  } finally {
    await s.close()
  }
})

test('列模型的地址：DeepSeek 去掉 /anthropic 后接 /models，Anthropic 接 /v1/models；回复按 id 去重排序', () => {
  const ds = { id: 'd', name: 'D', api: 'deepseek' as const, baseUrl: 'https://api.deepseek.com/anthropic', credential: 'd' }
  assert.equal(modelsEndpoint(ds, 'http://127.0.0.1:9/anthropic').url, 'http://127.0.0.1:9/models')
  assert.equal(modelsEndpoint({ ...ds, api: 'anthropic' }, 'https://gw.example').url, 'https://gw.example/v1/models?limit=1000')
  assert.deepEqual(parseModels({ data: [{ id: 'b' }, { id: 'a' }, { x: 1 }, { id: 'a' }] }), ['a', 'b'])
  assert.equal(parseModels({ models: [] }), undefined)
})

test('测试连接的报错不带 key：fetch 把请求头的值写进报错时也不回显；key 里不能有控制字符；只有 404、405 算连上了', async () => {
  let mode = 'throw'
  const s = await serve(() => {
    if (mode === 'throw') throw new TypeError(`Headers.append: "Bearer ${STORED}" is an invalid header value.`)
    return new Response('{}', { status: mode === '404' ? 404 : 502 })
  })
  try {
    assert.equal((await s.post('/api/settings/key', { service: 'deepseek', value: 'sk-abc\u0000def' })).status, 400)
    assert.ok(s.credentials.put(LOCAL_OWNER, 'deepseek', 'api-key', STORED).ok)
    const thrown = await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })
    assert.ok(!thrown.text.includes(STORED), thrown.text)
    assert.deepEqual(thrown.body, { ok: false, error: '连不上 api.deepseek.com：网络错误' })
    mode = '502'
    assert.deepEqual((await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })).body, { ok: false, error: 'DeepSeek 的模型列表接口返回 HTTP 502' })
    mode = '404'
    const missing = (await s.post<ModelListResponse>('/api/settings/test', { service: 'deepseek' })).body
    assert.equal(missing.ok === false && missing.connected, true)
  } finally {
    await s.close()
  }
})

test('列模型的回复边读边数：分块传输、没有 content-length 的超大回复读到上限就停下', async () => {
  const chunk = new Uint8Array(1024 * 1024).fill(32)
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent++ >= 10) return c.close()
      c.enqueue(chunk)
    },
  })
  assert.equal(await readCapped(new Response(body), 2 * 1024 * 1024), undefined)
  assert.ok(sent <= 4, `读到上限就停下（读了 ${sent} 块）`)
  assert.equal(await readCapped(new Response('{"data":[]}'), 100), '{"data":[]}')
})

test('加密凭据的密钥用不了时添加模型服务：不添加，说明原因', async () => {
  const s = await serve(undefined, null)
  try {
    const r = await s.post('/api/settings/service', { name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/anthropic', key: STORED })
    assert.equal(r.status, 409)
    assert.match(r.text, /存不了 key/)
    assert.equal((await s.get<SettingsResponse>('/api/settings')).body.services.length, 2)
  } finally {
    await s.close()
  }
})
