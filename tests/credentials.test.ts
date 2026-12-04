import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { explainOtherKey, MASTER_KEY_ENV, parseMasterKey, takeMasterKey, type MasterKey } from '../src/credentials/key.ts'
import { keyFilePath, resolveMasterKey } from '../src/credentials/key-file.ts'
import { Credentials } from '../src/credentials/store.ts'
import { LOCAL_OWNER, type Owner } from '../src/credentials/types.ts'

const ROOT = join(import.meta.dirname, '..')
const dirs: string[] = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const tmp = () => {
  const d = mkdtempSync(join(ROOT, 'node_modules', '.eos-cred-'))
  dirs.push(d)
  return d
}

const keyOf = (fill: number): MasterKey => {
  const s = parseMasterKey(Buffer.alloc(32, fill).toString('base64'))
  assert.equal(s.kind, 'ok')
  return (s as { key: MasterKey }).key
}
const K1 = keyOf(1)
const K2 = keyOf(2)
const SECRET = 'sk-test-0123456789-very-secret-value'

test('主密钥：32 字节 base64 才算有效；空白算没设置；指纹是 16 位十六进制且不含密钥本身', () => {
  assert.deepEqual(parseMasterKey(undefined), { kind: 'missing' })
  assert.deepEqual(parseMasterKey('  '), { kind: 'missing' })
  assert.equal(parseMasterKey('not*base64').kind, 'invalid')
  assert.match((parseMasterKey(Buffer.alloc(16).toString('base64')) as { error: string }).error, /16 字节，需要 32 字节/)
  const full = Buffer.alloc(32, 3).toString('base64')
  assert.equal(full.endsWith('='), true)
  assert.deepEqual(parseMasterKey(full.replace(/=+$/, '')), parseMasterKey(full), '省略末尾的 = 也认')
  assert.match(K1.id, /^[0-9a-f]{16}$/)
  assert.notEqual(K1.id, K2.id)
})

test('takeMasterKey 读出后从环境里删掉（格式不对也删）', () => {
  const env: NodeJS.ProcessEnv = { [MASTER_KEY_ENV]: Buffer.alloc(32, 1).toString('base64'), PATH: '/bin' }
  assert.equal(takeMasterKey(env).kind, 'ok')
  assert.deepEqual(env, { PATH: '/bin' })
  const bad: NodeJS.ProcessEnv = { [MASTER_KEY_ENV]: 'xx' }
  assert.equal(takeMasterKey(bad).kind, 'invalid')
  assert.equal(MASTER_KEY_ENV in bad, false)
})

test('保存、读取、替换、删除；列表不带值；替换保留创建时间', () => {
  let t = 1000
  const c = new Credentials(':memory:', K1, () => t)
  assert.deepEqual(c.put(LOCAL_OWNER, 'deepseek', 'api-key', SECRET), { ok: true })
  assert.deepEqual(c.get(LOCAL_OWNER, 'deepseek'), { kind: 'ok', value: SECRET })
  t = 2000
  assert.deepEqual(c.put(LOCAL_OWNER, 'deepseek', 'api-key', 'second'), { ok: true })
  assert.deepEqual(c.get(LOCAL_OWNER, 'deepseek'), { kind: 'ok', value: 'second' })
  assert.deepEqual(c.list(LOCAL_OWNER), [{ name: 'deepseek', kind: 'api-key', keyId: K1.id, createdAt: 1000, updatedAt: 2000 }])
  assert.ok(!JSON.stringify(c.list(LOCAL_OWNER)).includes('second'))
  assert.equal(c.delete(LOCAL_OWNER, 'deepseek'), true)
  assert.equal(c.delete(LOCAL_OWNER, 'deepseek'), false)
  assert.deepEqual(c.get(LOCAL_OWNER, 'deepseek'), { kind: 'absent' })
})

test('凭据按 owner 分开：别人的同名凭据看不到、删不掉', () => {
  const c = new Credentials(':memory:', K1)
  const other = 'user-2' as Owner
  c.put(LOCAL_OWNER, 'github.com', 'token', SECRET)
  assert.deepEqual(c.list(other), [])
  assert.deepEqual(c.get(other, 'github.com'), { kind: 'absent' })
  assert.equal(c.delete(other, 'github.com'), false)
  assert.equal(c.get(LOCAL_OWNER, 'github.com').kind, 'ok')
})

test('输入检查：名字、类型、空值、超长都拒绝，报中文原因', () => {
  const c = new Credentials(':memory:', K1)
  for (const name of ['', 'Upper', '-x', 'a/b', 'a b', 'x'.repeat(65)]) assert.equal((c.put(LOCAL_OWNER, name, 'token', 'v') as { error: string }).error.startsWith('凭据名不合规：'), true, name)
  assert.match((c.put(LOCAL_OWNER, 'x', 'password' as never, 'v') as { error: string }).error, /不认识的凭据类型/)
  assert.match((c.put(LOCAL_OWNER, 'x', 'token', '  ') as { error: string }).error, /不能为空/)
  assert.match((c.put(LOCAL_OWNER, 'x', 'token', 'v'.repeat(16 * 1024 + 1)) as { error: string }).error, /超过 16KB/)
  assert.deepEqual(c.list(LOCAL_OWNER), [])
})

test('没有主密钥：保存和读取都报中文错误并写明怎么生成；列表和删除照常', () => {
  const path = join(tmp(), 'eos.db')
  new Credentials(path, K1).put(LOCAL_OWNER, 'deepseek', 'api-key', SECRET)
  const c = new Credentials(path, undefined, Date.now, { keyError: '/data/secrets/master-key 不属于平台的用户' })
  assert.equal(c.usable, false)
  assert.match(
    (c.put(LOCAL_OWNER, 'x', 'token', 'v') as { error: string }).error,
    /^平台加密凭据用的密钥用不了（\/data\/secrets\/master-key 不属于平台的用户），不能保存或读取凭据。平台用一把密钥加密保存凭据，没有设置 EOS_MASTER_KEY 时自己生成/,
  )
  assert.match((c.get(LOCAL_OWNER, 'deepseek') as { error: string }).error, /密钥用不了/)
  assert.equal(c.list(LOCAL_OWNER).length, 1)
  assert.equal(c.delete(LOCAL_OWNER, 'deepseek'), true)
})

test('换了主密钥读不出来：说是另一把密钥、报出两边的指纹，按密钥的来源说怎么读回来', () => {
  const path = join(tmp(), 'eos.db')
  new Credentials(path, K1).put(LOCAL_OWNER, 'deepseek', 'api-key', SECRET)
  const r = new Credentials(path, K2).get(LOCAL_OWNER, 'deepseek')
  assert.equal(r.kind, 'error')
  assert.match((r as { error: string }).error, new RegExp(`是用另一把密钥加密的.*保存时的密钥指纹 ${K1.id}，现在的 ${K2.id}.*换回原来的密钥，或者删掉这条凭据重新录入`))
  const explained = new Credentials(path, K2, Date.now, { explainOther: id => explainOtherKey({ kind: 'env', fileKeyId: K1.id }, id) }).get(LOCAL_OWNER, 'deepseek')
  assert.match((explained as { error: string }).error, /去掉 EOS_MASTER_KEY 后重启平台就能读回来/)
  assert.match(explainOtherKey({ kind: 'env' }, K1.id), /把 EOS_MASTER_KEY 改回原来的值/)
  assert.match(explainOtherKey({ kind: 'file', path: '/x', created: false }, K1.id), /当时设置的 EOS_MASTER_KEY，或者之前自动生成、后来被删掉的密钥文件/)
})

test('stale：列出用另一把密钥保存的凭据和怎么读回来；没有主密钥时为空；keyError 只在用不了时有', () => {
  const path = join(tmp(), 'eos.db')
  new Credentials(path, K1).put(LOCAL_OWNER, 'deepseek', 'api-key', SECRET)
  new Credentials(path, K2).put(LOCAL_OWNER, 'github.com', 'token', SECRET)
  const c = new Credentials(path, K2, Date.now, { explainOther: id => `用 ${id} 存的` })
  assert.deepEqual(c.stale(LOCAL_OWNER), [{ name: 'deepseek', explain: `用 ${K1.id} 存的` }])
  new Credentials(path, K1).put(LOCAL_OWNER, 'github-app.github.com', 'github-app', '{"id":1}')
  assert.match(c.stale(LOCAL_OWNER).find(s => s.name === 'github-app.github.com')?.explain ?? '', /到代码托管页重新注册、授权/)
  assert.equal(c.keyError, undefined)
  const none = new Credentials(path, undefined, Date.now, { keyError: '坏了' })
  assert.deepEqual(none.stale(LOCAL_OWNER), [])
  assert.equal(none.keyError, '坏了')
})

const mode = (p: string) => statSync(p).mode & 0o7777

test('没有设置 EOS_MASTER_KEY：第一次生成密钥文件（目录 0700、文件 0600），以后读同一把；环境变量的值优先、不生成文件', () => {
  const data = join(tmp(), 'data')
  const first = resolveMasterKey({}, data)
  assert.equal(first.kind, 'ok')
  if (first.kind !== 'ok') return
  assert.deepEqual(first.source, { kind: 'file', path: keyFilePath(data), created: true })
  assert.equal(mode(join(data, 'secrets')), 0o700)
  assert.equal(mode(keyFilePath(data)), 0o600)
  assert.equal(readdirSync(join(data, 'secrets')).join(','), 'master-key', '临时文件不留下')
  const again = resolveMasterKey({}, data)
  assert.equal(again.kind === 'ok' && again.key.id, first.key.id)
  assert.equal(again.kind === 'ok' && again.source.kind === 'file' && again.source.created, false)
  // 设置了 EOS_MASTER_KEY：用它，并认出数据目录里那把的指纹；从 env 里删掉。
  const env: NodeJS.ProcessEnv = { [MASTER_KEY_ENV]: Buffer.alloc(32, 3).toString('base64') }
  const fromEnv = resolveMasterKey(env, data)
  assert.equal(fromEnv.kind === 'ok' && fromEnv.key.id, keyOf(3).id)
  assert.deepEqual(fromEnv.kind === 'ok' && fromEnv.source, { kind: 'env', fileKeyId: first.key.id })
  assert.equal(MASTER_KEY_ENV in env, false)
  const fresh = join(tmp(), 'data')
  assert.equal(resolveMasterKey({ [MASTER_KEY_ENV]: Buffer.alloc(32, 3).toString('base64') }, fresh).kind, 'ok')
  assert.equal(existsSync(join(fresh, 'secrets')), false, '设置了环境变量时不生成文件')
  // 设置了 EOS_MASTER_KEY 时只读文件，不改权限。
  chmodSync(join(data, 'secrets'), 0o750)
  assert.equal(resolveMasterKey({ [MASTER_KEY_ENV]: Buffer.alloc(32, 3).toString('base64') }, data).kind, 'ok')
  assert.equal(mode(join(data, 'secrets')), 0o750)
  chmodSync(join(data, 'secrets'), 0o700)
  // 格式不对的环境变量：报错，不退回文件。
  const bad = resolveMasterKey({ [MASTER_KEY_ENV]: 'xx' }, data)
  assert.equal(bad.kind, 'fail')
})

test('密钥文件：权限被放宽就收回；内容坏了、是符号链接时报错，不重新生成、不覆盖', () => {
  const data = join(tmp(), 'data')
  const first = resolveMasterKey({}, data)
  assert.equal(first.kind, 'ok')
  chmodSync(join(data, 'secrets'), 0o755)
  chmodSync(keyFilePath(data), 0o644)
  const again = resolveMasterKey({}, data)
  assert.equal(again.kind === 'ok' && first.kind === 'ok' && again.key.id === first.key.id, true)
  assert.equal(mode(join(data, 'secrets')), 0o700)
  assert.equal(mode(keyFilePath(data)), 0o600)
  writeFileSync(keyFilePath(data), 'not a key\n')
  const broken = resolveMasterKey({}, data)
  assert.equal(broken.kind, 'fail')
  assert.match(broken.kind === 'fail' ? broken.error : '', /master-key 不是 base64 编码/)
  assert.equal(readFileSync(keyFilePath(data), 'utf8'), 'not a key\n', '不覆盖')
  writeFileSync(keyFilePath(data), '')
  assert.match((resolveMasterKey({}, data) as { error: string }).error, /是空的/)
  // 文件换成指向别处的链接：不跟随。
  const elsewhere = join(tmp(), 'other-key')
  writeFileSync(elsewhere, `${Buffer.alloc(32, 4).toString('base64')}\n`)
  rmSync(keyFilePath(data))
  symlinkSync(elsewhere, keyFilePath(data))
  assert.match((resolveMasterKey({}, data) as { error: string }).error, /是符号链接，平台不跟随它/)
  // 目录换成链接也一样。
  const data2 = join(tmp(), 'data')
  mkdirSync(data2)
  symlinkSync(join(data, 'secrets'), join(data2, 'secrets'))
  assert.match((resolveMasterKey({}, data2) as { error: string }).error, /secrets 是符号链接/)
})

test('密钥目录或文件不属于平台的用户：报错，不重新生成、不改权限', { skip: process.getuid?.() !== 0 && '需要 root 才能改属主' }, () => {
  const data = join(tmp(), 'data')
  assert.equal(resolveMasterKey({}, data).kind, 'ok')
  const before = readFileSync(keyFilePath(data), 'utf8')
  chownSync(keyFilePath(data), 65534, 65534)
  assert.match((resolveMasterKey({}, data) as { error: string }).error, /master-key 不属于平台的用户（uid 0，它属于 uid 65534）/)
  assert.equal(readFileSync(keyFilePath(data), 'utf8'), before)
  chownSync(keyFilePath(data), 0, 0)
  chownSync(join(data, 'secrets'), 65534, 65534)
  assert.match((resolveMasterKey({}, data) as { error: string }).error, /secrets 不属于平台的用户/)
})

test('两个进程同时第一次启动：只生成一把，都读到同一把', () => {
  const data = join(tmp(), 'data')
  const script = `import { resolveMasterKey } from ${JSON.stringify(join(ROOT, 'src/credentials/key-file.ts'))}
const s = resolveMasterKey({}, process.argv[1])
process.stdout.write(s.kind === 'ok' ? s.key.id : 'fail:' + s.error)`
  const runs = Array.from({ length: 6 }, () => spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script, data], { cwd: ROOT }))
  return Promise.all(
    runs.map(
      p =>
        new Promise<string>(resolve => {
          let out = ''
          p.stdout.on('data', d => (out += d))
          p.on('close', () => resolve(out))
        }),
    ),
  ).then(ids => {
    assert.equal(new Set(ids).size, 1, ids.join(' '))
    assert.match(ids[0]!, /^[0-9a-f]{16}$/)
  })
})

test('篡改：密文、标签被改，或把一行的密文挪到另一行（名字、类型、owner 不同），都解密失败', () => {
  const path = join(tmp(), 'eos.db')
  const c = new Credentials(path, K1)
  c.put(LOCAL_OWNER, 'a', 'token', SECRET)
  c.put(LOCAL_OWNER, 'b', 'token', 'other')
  c.put('user-2' as Owner, 'a', 'token', 'theirs')
  const db = new DatabaseSync(path)
  const copy = (from: string, fromOwner: string, to: string, toOwner: string) =>
    db
      .prepare(
        'UPDATE credentials SET iv = (SELECT iv FROM credentials WHERE owner = ? AND name = ?), tag = (SELECT tag FROM credentials WHERE owner = ? AND name = ?), ciphertext = (SELECT ciphertext FROM credentials WHERE owner = ? AND name = ?) WHERE owner = ? AND name = ?',
      )
      .run(fromOwner, from, fromOwner, from, fromOwner, from, toOwner, to)
  copy('a', 'local', 'b', 'local')
  assert.match((c.get(LOCAL_OWNER, 'b') as { error: string }).error, /解密失败/, '换名字')
  copy('a', 'local', 'a', 'user-2')
  assert.match((c.get('user-2' as Owner, 'a') as { error: string }).error, /解密失败/, '换 owner')
  db.prepare("UPDATE credentials SET kind = 'api-key' WHERE owner = 'local' AND name = 'a'").run()
  assert.match((c.get(LOCAL_OWNER, 'a') as { error: string }).error, /解密失败/, '改类型')
  db.prepare("UPDATE credentials SET kind = 'token' WHERE owner = 'local' AND name = 'a'").run()
  assert.equal(c.get(LOCAL_OWNER, 'a').kind, 'ok')
  db.prepare("UPDATE credentials SET tag = substr(tag, 1, 4) WHERE owner = 'local' AND name = 'a'").run()
  assert.match((c.get(LOCAL_OWNER, 'a') as { error: string }).error, /解密失败/, '截短的认证标签')
  c.put(LOCAL_OWNER, 'a', 'token', SECRET)
  db.prepare("UPDATE credentials SET ciphertext = zeroblob(length(ciphertext)) WHERE owner = 'local' AND name = 'a'").run()
  assert.match((c.get(LOCAL_OWNER, 'a') as { error: string }).error, /解密失败/, '改密文')
  c.put(LOCAL_OWNER, 'a', 'token', SECRET)
  db.prepare("UPDATE credentials SET iv = zeroblob(12) WHERE owner = 'local' AND name = 'a'").run()
  assert.match((c.get(LOCAL_OWNER, 'a') as { error: string }).error, /解密失败/, '改 IV')
  db.close()
})

test('数据库行格式不对：列表照样列出（不认识的类型标成 unknown），读取报"记录格式不对"', () => {
  const path = join(tmp(), 'eos.db')
  const c = new Credentials(path, K1, () => 5)
  c.put(LOCAL_OWNER, 'a', 'token', SECRET)
  c.put(LOCAL_OWNER, 'b', 'token', SECRET)
  const db = new DatabaseSync(path)
  db.prepare("UPDATE credentials SET kind = 'ssh-key' WHERE name = 'a'").run()
  db.prepare("UPDATE credentials SET iv = 'text' WHERE name = 'b'").run()
  c.put(LOCAL_OWNER, 'c', 'token', SECRET)
  db.prepare("UPDATE credentials SET created_at = 'not-a-number' WHERE name = 'c'").run()
  db.close()
  assert.deepEqual(
    c.list(LOCAL_OWNER).map(i => [i.name, i.kind]),
    [
      ['a', 'unknown'],
      ['b', 'token'],
      ['c', 'unknown'],
    ],
  )
  assert.equal(c.delete(LOCAL_OWNER, 'c'), true, '列出来的坏行能删掉')
  assert.match((c.get(LOCAL_OWNER, 'a') as { error: string }).error, /类型「ssh-key」不认识/)
  assert.match((c.get(LOCAL_OWNER, 'b') as { error: string }).error, /记录格式不对/)
})

test('数据库文件（含 WAL）里找不到明文；同一个值存两次密文不同', () => {
  const dir = tmp()
  const c = new Credentials(join(dir, 'eos.db'), K1)
  c.put(LOCAL_OWNER, 'a', 'token', SECRET)
  c.put(LOCAL_OWNER, 'b', 'token', SECRET)
  for (const f of readdirSync(dir)) assert.ok(!readFileSync(join(dir, f)).includes(SECRET), f)
  const db = new DatabaseSync(join(dir, 'eos.db'))
  const rows = db.prepare('SELECT ciphertext FROM credentials').all() as { ciphertext: Uint8Array }[]
  assert.notDeepEqual(Buffer.from(rows[0]!.ciphertext), Buffer.from(rows[1]!.ciphertext))
  db.close()
  c.close()
})

test('平台进程读出主密钥后，起的子进程环境里没有它', () => {
  const key = Buffer.alloc(32, 9).toString('base64')
  const script = `import { takeMasterKey } from ${JSON.stringify(join(ROOT, 'src/credentials/key.ts'))}
import { execFileSync } from 'node:child_process'
takeMasterKey(process.env)
process.stdout.write(execFileSync('env', { encoding: 'utf8' }))`
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, [MASTER_KEY_ENV]: key } })
  assert.equal(r.status, 0, r.stderr)
  assert.ok(!r.stdout.includes(MASTER_KEY_ENV) && !r.stdout.includes(key), r.stdout)
})
