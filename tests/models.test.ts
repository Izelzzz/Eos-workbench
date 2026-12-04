import assert from 'node:assert/strict'
import { test } from 'node:test'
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
  for (const odd of ['https://gw.example/x?a=1', 'https://gw.example/x#y']) assert.throws(() => checkBaseUrl(odd, 'X'), /不能带查询参数/, odd)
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
