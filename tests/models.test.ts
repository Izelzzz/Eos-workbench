import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { addService, allServices, chooseFor, defaultExecutor, defaultModelFor, removeService, serviceFor, setDefaultExecutor, type ExecutorInfo } from '../src/models/choice.ts'
import { customCredential, EMPTY, ModelSettingsStore, parseSettings } from '../src/models/settings.ts'
import { addressFacts, addressValue, BUILTIN_SERVICES, checkBaseUrl, keyEnvs, keyValue, resolveService, serviceAddress, type ModelService } from '../src/models/services.ts'

const DEEPSEEK = BUILTIN_SERVICES.find(s => s.id === 'deepseek')!
const ANTHROPIC = BUILTIN_SERVICES.find(s => s.id === 'anthropic')!

test('内置的两家沿用拆分前的凭据名和环境变量：已经存的 key 不用重新录入', () => {
  assert.deepEqual(
    BUILTIN_SERVICES.map(s => [s.id, s.api, s.credential, s.keyEnv, s.baseUrlEnv]),
    [
      ['deepseek', 'deepseek', 'deepseek', 'DEEPSEEK_API_KEY', 'EOS_MODEL_BASE_URL'],
      ['anthropic', 'anthropic', 'anthropic', 'ANTHROPIC_API_KEY', 'EOS_ANTHROPIC_BASE_URL'],
    ],
  )
  assert.deepEqual(keyEnvs(), ['DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY'])
  const dup: ModelService = { ...ANTHROPIC, id: 'gateway' }
  assert.deepEqual(keyEnvs([ANTHROPIC, dup]), ['ANTHROPIC_API_KEY'], '同一个变量只取一次')
})

test('接口地址只接受 https 或本机 http，不带用户名和密码；报错里不带原始地址', () => {
  for (const ok of ['https://gateway.example/anthropic', 'http://127.0.0.1:8080/anthropic', 'http://localhost:1/anthropic', 'http://[::1]:1/anthropic']) assert.equal(checkBaseUrl(ok, 'X'), ok)
  assert.equal(checkBaseUrl('HTTP://LOCALHOST:1/anthropic', 'X'), 'http://localhost:1/anthropic', '写法统一')
  assert.equal(checkBaseUrl('http://127.0.0.1:9/', 'X'), 'http://127.0.0.1:9', '去掉结尾的斜杠')
  assert.throws(() => checkBaseUrl('http://relay.internal/anthropic', 'X'), /X 只能是 https 地址，或者本机的 http 地址/)
  assert.throws(() => checkBaseUrl('not a url', 'X'), /X 不是合法的地址/)
  for (const odd of ['https://gw.example/x?a=1', 'https://gw.example/x#y', 'https://gw.example/x?', 'https://gw.example/x#', 'https://gw.example/x?#']) assert.throws(() => checkBaseUrl(odd, 'X'), /不能带查询参数/, odd)
  for (const bad of ['https://user:secret-pw@gateway.example/anthropic', 'http://user:secret-pw@relay.internal/anthropic'])
    assert.throws(
      () => checkBaseUrl(bad, 'X'),
      (e: Error) => !e.message.includes('secret-pw'),
    )
})

test('服务的地址：没设环境变量时用默认的；设了时用它；不合法时不能用，不悄悄退回默认地址', () => {
  assert.deepEqual(serviceAddress(DEEPSEEK, {}), { kind: 'ok', url: 'https://api.deepseek.com/anthropic' })
  assert.deepEqual(serviceAddress(ANTHROPIC, { EOS_ANTHROPIC_BASE_URL: '' }), { kind: 'ok', url: 'https://api.anthropic.com' })
  assert.deepEqual(serviceAddress(DEEPSEEK, { EOS_MODEL_BASE_URL: 'http://127.0.0.1:5/anthropic' }), { kind: 'ok', url: 'http://127.0.0.1:5/anthropic', env: 'EOS_MODEL_BASE_URL' })
  // 环境里别的变量（例如 DEEPSEEK_BASE_URL）不起作用
  assert.deepEqual(serviceAddress(DEEPSEEK, { DEEPSEEK_BASE_URL: 'http://elsewhere/anthropic' }), { kind: 'ok', url: 'https://api.deepseek.com/anthropic' })
  const bad = serviceAddress(ANTHROPIC, { EOS_ANTHROPIC_BASE_URL: 'http://example.com' })
  assert.equal(bad.kind, 'invalid')
  assert.throws(() => addressValue({ service: ANTHROPIC, address: bad, key: { source: 'missing' } }), /EOS_ANTHROPIC_BASE_URL 只能是 https/)
})

test('地址的事实：官方主机的判断不被大小写、端口、相似的主机名骗过', () => {
  const official = (raw: string) => {
    const f = addressFacts(DEEPSEEK, serviceAddress(DEEPSEEK, { EOS_MODEL_BASE_URL: raw }))
    return f.kind === 'ok' && f.official
  }
  assert.equal(official(`https://${['API', 'DeepSeek', 'com'].join('.')}:443/anthropic`), true)
  for (const lookalike of ['https://api.deepseek.com:8443/x', 'https://api.deepseek.com.evil.example/x', 'https://evilapi.deepseek.com/x']) assert.equal(official(lookalike), false, lookalike)
})

test('key：凭据存储优先，没有才用启动时取走的环境变量；读不出来时报错，不退回环境变量', () => {
  const creds = (r: { kind: 'ok'; value: string } | { kind: 'error'; error: string } | { kind: 'absent' }) => ({ get: () => r }) as never
  const envKeys = new Map([['DEEPSEEK_API_KEY', 'sk-env']])
  assert.deepEqual(resolveService(DEEPSEEK, { credentials: creds({ kind: 'ok', value: 'sk-store' }), envKeys, env: {} }).key, { source: 'credentials', value: 'sk-store' })
  assert.deepEqual(resolveService(DEEPSEEK, { credentials: creds({ kind: 'absent' }), envKeys, env: {} }).key, { source: 'env', value: 'sk-env' })
  const broken = resolveService(DEEPSEEK, { credentials: creds({ kind: 'error', error: '解密失败' }), envKeys, env: {} })
  assert.throws(() => keyValue(broken), /DeepSeek 的 API key 读不出来：解密失败/)
  const none = resolveService(ANTHROPIC, { credentials: undefined, envKeys, env: {} })
  assert.throws(() => keyValue(none), /没有可用的 Anthropic API key：凭据存储里没有 anthropic，也没有设置 ANTHROPIC_API_KEY/)
})

// ---- 设置页上的选择 ----

const INFO: ExecutorInfo[] = [
  { name: 'x', api: 'deepseek', defaultService: 'deepseek', defaultModel: 'x-default' },
  { name: 'y', api: 'anthropic', defaultService: 'anthropic', defaultModel: 'y-default' },
]
const ok = <T>(r: { ok: true; settings: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(r.error)
  return r.settings
}

test('没有设置时：默认执行器是登记的第一个，每个执行器用它声明的服务和模型', () => {
  assert.equal(defaultExecutor(EMPTY, INFO), 'x')
  assert.equal(defaultModelFor(INFO[1]!, EMPTY), 'y-default')
  const s = serviceFor(INFO[1]!, EMPTY)
  assert.equal(s.ok && s.service.id, 'anthropic')
})

test('改默认执行器、执行器的服务和默认模型；null 恢复默认；名字和接口类型核对', () => {
  let s = ok(setDefaultExecutor(EMPTY, 'y', INFO))
  assert.equal(defaultExecutor(s, INFO), 'y')
  assert.equal(defaultExecutor({ ...s, defaultExecutor: 'gone' }, INFO), 'x', '选的执行器不再登记时退回第一个')
  assert.equal(setDefaultExecutor(EMPTY, 'z', INFO).ok, false)
  s = ok(chooseFor(s, 'x', { model: ' deepseek-v4-pro ' }, INFO))
  assert.equal(defaultModelFor(INFO[0]!, s), 'deepseek-v4-pro')
  assert.match(String((chooseFor(s, 'x', { service: 'anthropic' }, INFO) as { error: string }).error), /接不了模型服务「Anthropic」的接口/)
  assert.match(String((chooseFor(s, 'x', { model: 'bad model' }, INFO) as { error: string }).error), /模型名只能由/)
  assert.match(String((chooseFor(s, 'x', { service: 'nope' }, INFO) as { error: string }).error), /没有模型服务「nope」/)
  s = ok(chooseFor(s, 'x', { model: null }, INFO))
  assert.deepEqual(s.executors, {}, '都恢复默认后不留空的选择')
})

test('添加的模型服务：地址按同样的规则核对，名字不重复；执行器选了它就用它的 key 和地址；在用时不能删', () => {
  assert.equal(addService(EMPTY, { id: 'custom-00000001', name: '网关', api: 'deepseek', baseUrl: 'http://gw.example/a' }).ok, false, '只接受 https 或本机 http')
  assert.equal(addService(EMPTY, { id: 'custom-00000001', name: 'deepseek', api: 'deepseek', baseUrl: 'https://gw.example/a' }).ok, false, '和内置的重名')
  assert.equal(addService(EMPTY, { id: 'gw', name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/a' }).ok, false, 'id 的格式')
  assert.equal(addService(EMPTY, { id: 'custom-00000001', name: '网关', api: 'deepseek', baseUrl: `https://gw.example/${'a'.repeat(2100)}` }).ok, false, '地址太长')
  const full = { ...EMPTY, services: Array.from({ length: 50 }, (_, i) => ({ id: `custom-${String(i).padStart(8, '0')}`, name: `s${i}`, api: 'deepseek' as const, baseUrl: 'https://gw.example' })) }
  assert.match(String((addService(full, { id: 'custom-ffffffff', name: '第 51 家', api: 'deepseek', baseUrl: 'https://gw.example' }) as { error: string }).error), /最多添加 50 家/)
  let s = ok(addService(EMPTY, { id: 'custom-00000001', name: '网关', api: 'deepseek', baseUrl: 'https://gw.example/a/' }))
  const svc = allServices(s).at(-1)!
  assert.deepEqual([svc.baseUrl, svc.credential, svc.keyEnv], ['https://gw.example/a', customCredential('custom-00000001'), undefined])
  s = ok(chooseFor(s, 'x', { service: 'custom-00000001' }, INFO))
  const chosen = serviceFor(INFO[0]!, s)
  assert.equal(chosen.ok && chosen.service.id, 'custom-00000001')
  assert.match(String((removeService(s, 'custom-00000001') as { error: string }).error), /执行器 「x」还在用它/)
  assert.match(String((removeService(s, 'deepseek') as { error: string }).error), /不能删除/)
  s = ok(chooseFor(s, 'x', { service: null }, INFO))
  assert.deepEqual(ok(removeService(s, 'custom-00000001')).services, [])
  // 选的服务被别的途径删掉（例如手改数据库）：不能用，说清楚怎么修
  const broken = serviceFor(INFO[0]!, { ...EMPTY, executors: { x: { service: 'custom-ffffffff' } } })
  assert.match(broken.ok ? '' : broken.error, /不存在了：在设置页给它另选一家/)
})

test('设置存在数据库里：重开后还在；存的格式不对时当作没有设置并给出原因，改的时候从空的改起、覆盖掉坏的', () => {
  const path = join(mkdtempSync(join(import.meta.dirname, '..', 'node_modules', '.eos-test-')), 'eos.db')
  const a = new ModelSettingsStore(path)
  assert.deepEqual(a.read(), { settings: EMPTY })
  ok(a.update(s => setDefaultExecutor(s, 'y', INFO)))
  assert.equal(a.update(s => setDefaultExecutor(s, 'z', INFO)).ok, false)
  a.close()
  const b = new ModelSettingsStore(path)
  assert.equal(b.read().settings.defaultExecutor, 'y')
  const db = new DatabaseSync(path)
  db.prepare('UPDATE model_settings SET value = ? WHERE id = 1').run('{"executors":{"x":{"model":"has space"}},"services":[]}')
  db.close()
  const r = b.read()
  assert.deepEqual(r.settings, EMPTY)
  assert.match(r.error ?? '', /格式不对/)
  ok(b.update(s => setDefaultExecutor(s, 'x', INFO)))
  assert.deepEqual(b.read(), { settings: { ...EMPTY, defaultExecutor: 'x' } })
  // 写进去读不回来的设置不写（否则下一次读会当作没有设置）
  assert.equal(b.update(s => ({ ok: true, settings: { ...s, executors: { x: { model: 'has space' } } } })).ok, false)
  assert.deepEqual(b.read(), { settings: { ...EMPTY, defaultExecutor: 'x' } })
  b.close()
  assert.equal(parseSettings('nope').ok, false)
  // 手改或旧版本写的明文 http 地址：读出时不认，key 不会明文发出去
  assert.equal(parseSettings(JSON.stringify({ executors: {}, services: [{ id: 'custom-00000001', name: 'g', api: 'deepseek', baseUrl: 'http://gw.example/a' }] })).ok, false)
  assert.equal(parseSettings(JSON.stringify({ executors: {}, services: [{ id: 'custom-00000001', name: 'g', api: 'deepseek', baseUrl: 'https://gw.example/a' }] })).ok, true)
})
