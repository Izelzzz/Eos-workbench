import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { MCP_NAME } from '../src/chat/chat.ts'
import { PROPOSE_TOOL } from '../src/chat/proposals.ts'
import { saveProposal } from '../src/chat/save.ts'
import { ChatStore } from '../src/chat/store.ts'
import { redactText } from '../src/credentials/redact.ts'
import { Credentials } from '../src/credentials/store.ts'
import { Supervisor } from '../src/runner/supervisor.ts'
import { Store } from '../src/store/store.ts'
import { WebChats } from '../src/web/chat.ts'
import { createWebServer } from '../src/web/server.ts'
import type { ChatListItem, ChatStreamLine, ChatView, CreateChatTaskResponse, DropChatProposalResponse, SaveChatProposalResponse } from '../src/web/types.ts'
import { execFileSync } from 'node:child_process'
import { PROPOSE_TASK_TOOL } from '../src/chat/tasks.ts'
import { acquire } from '../src/runner/lock.ts'
import { FakeExecutor } from './fake-executor.ts'
import { McpExecutor, type McpScript } from './mcp-executor.ts'

// 运行时拼出来：源码里不出现像 key 的整串字面量（gitleaks）。
const SECRET = ['sk', 'webchat', 'test', '0123456789', 'secret'].join('-')
const dirs: string[] = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const propose = `mcp__${MCP_NAME}__${PROPOSE_TOOL}`

/** 起一个带对话的网页服务。make 给出假 agent 的剧本（std 读平台上现在的 standard 工作流）。 */
const serve = async (make: (std: () => string) => McpScript, withChat = true) => {
  const dir = mkdtempSync(join(tmpdir(), 'eos-web-chat-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'static'))
  writeFileSync(join(dir, 'static', 'index.html'), '<html>eos</html>')
  const store = new Store(join(dir, 'eos.db'))
  const supervisor = new Supervisor({ store, executor: new FakeExecutor(async () => 'x'), dataDir: dir, pollMs: 5 })
  const credentials = new Credentials(join(dir, 'eos.db'), undefined)
  const redact = (s: string) => redactText(s, [SECRET])
  const started: string[] = []
  /** 设了就让开始运行失败（原因是它）：测试「建好了但没能开始运行」。 */
  const startFails: { reason?: string } = {}
  const chat = new WebChats({
    store,
    conventions: supervisor.conventions,
    executor: new McpExecutor(make(() => store.convention('workflow', 'standard')!.content)),
    dataDir: dir,
    redact,
    changes: () => ({ base: 'b', head: 'h', files: [], omitted: 0 }),
    now: Date.now,
    createTask: input => supervisor.create(input),
    // 只记下要开始运行的任务，不真的运行（运行由 Supervisor 的测试管）。
    startTask: id => (startFails.reason !== undefined ? { ok: false, error: startFails.reason } : (started.push(id), { ok: true, done: new Promise(() => {}) })),
  })
  const server = createWebServer({ store, supervisor, replay: { traceOf: async () => [] }, staticDir: join(dir, 'static'), credentials, ...(withChat ? { chat } : {}) })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown, origin = base) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
  /** 发一句话，收齐推送的每一行。 */
  const say = async (body: Record<string, unknown>): Promise<ChatStreamLine[]> => {
    const res = await post('/api/chats', body)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /application\/x-ndjson/)
    return (await res.text())
      .split('\n')
      .filter(l => l !== '')
      .map(l => JSON.parse(l) as ChatStreamLine)
  }
  const view = async (id: string) => (await (await fetch(`${base}/api/chats/${id}`)).json()) as ChatView
  const save = async (id: number, body: Record<string, unknown> = {}) => (await (await post(`/api/chats/proposals/${id}/save`, body)).json()) as SaveChatProposalResponse
  const standard = () => store.convention('workflow', 'standard')!.content
  return {
    dir,
    store,
    conventions: supervisor.conventions,
    chat,
    base,
    post,
    say,
    view,
    save,
    standard,
    started,
    startFails,
    supervisor,
    close: () => new Promise(r => server.close(() => (credentials.close(), r(undefined)))),
  }
}

/** 先读一次 standard，再按 args 提议，最后回复。 */
const reading = (args: () => Record<string, unknown>): McpScript => {
  let proposed = false
  return ({ results }) => {
    if (results.length === 0) return { tool: `mcp__${MCP_NAME}__get_convention`, args: { kind: 'workflow', name: 'standard' } }
    if (!proposed) {
      proposed = true
      return { tool: propose, args: args() }
    }
    return { reply: '提了一条，等你确认' }
  }
}

test('a new chat streams what the agent reads and writes, then the result; the chat is listed and its reads are recorded', async () => {
  const s = await serve(std => reading(() => ({ kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, 'description: 新说明'), rationale: '改说明' })))
  try {
    const lines = await s.say({ text: '把 standard 的说明改一下' })
    assert.deepEqual(
      lines.map(l => l.type),
      ['read', 'read', 'text', 'done'],
    )
    assert.deepEqual(lines[0], { type: 'read', id: 't1', tool: 'get_convention', args: JSON.stringify({ kind: 'workflow', name: 'standard' }) }, 'the MCP prefix is not shown')
    const second = lines[1]!
    assert.equal(second.type === 'read' ? second.tool : undefined, PROPOSE_TOOL)
    assert.deepEqual(lines[2], { type: 'text', text: '提了一条，等你确认' })
    const done = lines[3] as Extract<ChatStreamLine, { type: 'done' }>
    assert.ok(done.ok)
    const list = (await (await fetch(`${s.base}/api/chats`)).json()) as { id: string; actor: string }[]
    assert.deepEqual(
      list.map(c => [c.id, c.actor]),
      [[done.chat, 'web']],
    )
    const v = await s.view(done.chat)
    assert.deepEqual(
      v.log.map(m => m.role),
      ['user', 'assistant'],
    )
    const reply = v.log[1]!
    assert.ok(reply.role === 'assistant')
    assert.deepEqual(
      reply.call.reads.map(r => r.tool),
      ['get_convention', PROPOSE_TOOL],
    )
    assert.equal(v.metrics.reads, 1)
    // 接着说：同一个对话。
    const next = await s.say({ chat: done.chat, text: '再看看' })
    assert.deepEqual(next.at(-1), { type: 'done', ok: true, chat: done.chat })
    assert.equal((await s.view(done.chat)).log.length, 4)
  } finally {
    await s.close()
  }
})

test('a proposal is shown with its state, the current version and the permission code; saving needs that code and records the operator as web', async () => {
  const s = await serve(std => reading(() => ({ kind: 'workflow', name: 'standard', content: std().replaceAll('timeoutSec: 600', 'timeoutSec: 60'), rationale: '缩短超时' })))
  try {
    const done = (await s.say({ text: '缩短检查超时' })).at(-1) as Extract<ChatStreamLine, { type: 'done'; ok: true }>
    const v = await s.view(done.chat)
    assert.equal(v.proposals.length, 1)
    const p = v.proposals[0]!
    assert.equal(p.state, 'pending')
    assert.equal(p.current?.version, 1)
    assert.equal(p.current?.content, s.standard())
    assert.ok(p.permissions.includes('改了检查命令和平台动作'))
    assert.match(p.code ?? '', /^[0-9a-f]{8}$/)
    const before = s.store.conventionHistory('workflow', 'standard').length
    // 不带确认码、带错的确认码：都拒绝，约定不变。
    for (const body of [{}, { confirm: '00000000' }]) {
      const r = await s.save(p.proposal.id, body)
      assert.equal(r.ok, false)
      assert.equal(!r.ok && r.code, p.code)
      assert.equal(s.store.conventionHistory('workflow', 'standard').length, before)
    }
    const r = await s.save(p.proposal.id, { confirm: p.code, note: '网页确认' })
    assert.deepEqual(r, { ok: true, version: 2, permissions: p.permissions })
    const row = s.store.convention('workflow', 'standard')!
    assert.equal(row.actor, 'web')
    assert.match(row.note, new RegExp(`^来自对话 ${done.chat} 的提议 #${p.proposal.id}（确认了权限改动：.*）：网页确认$`))
    const after = (await s.view(done.chat)).proposals[0]!
    assert.equal(after.state, 'saved')
    assert.equal(after.proposal.saved?.actor, 'web')
    assert.equal(after.code, undefined)
    assert.equal((await s.save(p.proposal.id, { confirm: p.code })).ok, false, 'saved only once')
  } finally {
    await s.close()
  }
})

test('the web save writes the convention and the proposal mark through the store’s own connection (a ChatStore on another connection cannot)', async () => {
  const s = await serve(std => reading(() => ({ kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, 'description: 新说明'), rationale: '改说明' })))
  try {
    const done = (await s.say({ text: '改说明' })).at(-1) as Extract<ChatStreamLine, { type: 'done'; ok: true }>
    const id = (await s.view(done.chat)).proposals[0]!.proposal.id
    // 同一个连接：在 store.db 开的写事务里，网页服务的 ChatStore 能写，store.db 读得到这笔还没提交的写入；回滚之后就没了。
    s.store.db.exec('BEGIN IMMEDIATE')
    const salt = s.chat.chats.confirmSalt(id)
    const seen = s.store.db.prepare('SELECT confirm_salt FROM chat_proposals WHERE id = ?').get(id) as { confirm_salt: string | null }
    s.store.db.exec('ROLLBACK')
    assert.equal(seen.confirm_salt, salt)
    assert.equal((s.store.db.prepare('SELECT confirm_salt FROM chat_proposals WHERE id = ?').get(id) as { confirm_salt: string | null }).confirm_salt, null)
    // 对照：提议表换一个连接，保存在事务里碰到库被锁，整笔回滚。这就是 WebChats 自己从 store.db 建 ChatStore 的原因。
    const otherDb = new DatabaseSync(join(s.dir, 'eos.db'))
    const other = new ChatStore(otherDb)
    assert.throws(() => saveProposal({ store: s.store, chats: other, conventions: s.conventions, redact: x => x, id, actor: 'web', now: Date.now }), /locked|busy/i)
    otherDb.close()
    assert.equal(s.store.conventionHistory('workflow', 'standard').length, 1)
    assert.equal(s.chat.chats.proposal(id)!.saved, undefined)
    const r = await s.save(id)
    assert.deepEqual(r, { ok: true, version: 2, permissions: [] })
    assert.equal(s.chat.chats.proposal(id)!.saved?.version, 2)
  } finally {
    await s.close()
  }
})

test('while the turn has no reply yet, the proposal shows as unanswered with no code, and saving it is refused', async () => {
  let during: { view: ChatView; save: SaveChatProposalResponse } | undefined
  let proposed = false
  const s = await serve(std => () => {
    if (!proposed) {
      proposed = true
      return { tool: propose, args: { kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, 'description: 新说明'), rationale: '改说明' } }
    }
    return { reply: '好了' }
  })
  try {
    // 这一轮进行中（提议已经落库、回复还没写）：从另一个请求看。
    const chats = s.chat.chats
    const original = chats.append.bind(chats)
    chats.append = (id, m) => {
      if (m.role === 'assistant' && during === undefined) {
        const pid = chats.proposals(id)[0]!.id
        during = { view: { ...s.chat.detail(id)! }, save: s.chat.save(pid, {}) as SaveChatProposalResponse }
      }
      return original(id, m)
    }
    await s.say({ text: '改说明' })
    assert.equal(during?.view.proposals[0]?.state, 'unanswered')
    assert.equal(during?.view.proposals[0]?.code, undefined)
    assert.equal(during?.save.ok, false)
    assert.match((during!.save as { error: string }).error, /所在的那一轮还没有回复/)
  } finally {
    await s.close()
  }
})

test('the whole chat view is redacted: messages, title and proposals recorded before the platform held that credential', async () => {
  const s = await serve(std => reading(() => ({ kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, 'description: 新说明'), rationale: '改说明' })))
  try {
    const done = (await s.say({ text: '改说明' })).at(-1) as Extract<ChatStreamLine, { type: 'done'; ok: true }>
    const id = (await s.view(done.chat)).proposals[0]!.proposal.id
    // 模拟：提议记下之后，平台才有了一个和其中一段相同的凭据值。
    s.store.db.prepare('UPDATE chat_proposals SET content = content || ? WHERE id = ?').run(`\n# ${SECRET}\n`, id)
    // 用户把 key 贴进了对话（标题取自第一句话），平台之后才把它存成凭据。
    s.store.db.prepare("UPDATE chat_messages SET text = text || ? WHERE chat_id = ? AND role = 'user'").run(` ${SECRET}`, done.chat)
    s.store.db.prepare('UPDATE chats SET title = title || ? WHERE id = ?').run(` ${SECRET}`, done.chat)
    const text = JSON.stringify(await s.view(done.chat))
    assert.ok(!text.includes(SECRET))
    assert.equal((await s.save(id)).ok, false, 'and it cannot be saved')
  } finally {
    await s.close()
  }
})

test('chat writes need a same-origin JSON request; without a chat agent the endpoints answer 503', async () => {
  const s = await serve(() => () => ({ reply: 'x' }))
  try {
    const evil = await s.post('/api/chats', { text: '你好' }, 'https://evil.example')
    assert.equal(evil.status, 403)
    const form = await fetch(`${s.base}/api/chats`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: s.base }, body: 'text=你好' })
    assert.equal(form.status, 415, 'not JSON')
    assert.equal((await s.post('/api/chats/proposals/1/save', {}, 'https://evil.example')).status, 403)
    assert.deepEqual(await (await fetch(`${s.base}/api/chats`)).json(), [], 'nothing was created')
    const bad = await s.say({ text: 42 })
    assert.deepEqual(bad, [{ type: 'done', ok: false, error: '需要 text（要说的话）' }])
    assert.equal((await fetch(`${s.base}/api/chats/cnope`)).status, 404)
  } finally {
    await s.close()
  }
  const none = await serve(() => () => ({ reply: 'x' }), false)
  try {
    assert.equal((await fetch(`${none.base}/api/chats`)).status, 503)
    assert.equal((await none.post('/api/chats', { text: '你好' })).status, 503)
    assert.equal((await none.post('/api/chats/proposals/1/save', {})).status, 503)
    assert.equal((await fetch(`${none.base}/api/chats/cabc`)).status, 503)
  } finally {
    await none.close()
  }
})

test('a turn that throws ends the stream with an error line, and the server keeps serving', async () => {
  const s = await serve(() => () => ({ reply: 'x' }))
  try {
    s.chat.chats.append = () => {
      throw new Error(`库被锁了 ${SECRET}`)
    }
    const lines = await s.say({ text: '你好' })
    const last = lines.at(-1) as Extract<ChatStreamLine, { type: 'done' }>
    assert.equal(last.ok, false)
    assert.match(!last.ok ? last.error : '', /这一轮出错了：库被锁了/)
    assert.ok(!JSON.stringify(lines).includes(SECRET), 'the error is redacted')
    assert.equal((await fetch(`${s.base}/api/chats`)).status, 200, 'still serving')
  } finally {
    await s.close()
  }
})

test('a stale proposal still lists its permission changes, but has no code and cannot be saved', async () => {
  const s = await serve(std => reading(() => ({ kind: 'workflow', name: 'standard', content: std().replaceAll('timeoutSec: 600', 'timeoutSec: 60'), rationale: '缩短超时' })))
  try {
    const done = (await s.say({ text: '缩短检查超时' })).at(-1) as Extract<ChatStreamLine, { type: 'done'; ok: true }>
    s.conventions.save({ kind: 'workflow', name: 'standard', content: s.standard().replace(/^description: .*$/m, 'description: 别人改的'), actor: 'cli' }, Date.now())
    const v = (await s.view(done.chat)).proposals[0]!
    assert.equal(v.state, 'stale')
    assert.ok(v.permissions.includes('改了检查命令和平台动作'))
    assert.equal(v.code, undefined)
    assert.equal((await s.save(v.proposal.id, {})).ok, false)
  } finally {
    await s.close()
  }
})

/** 一个真实的本机 git 仓库，加一个用过它的旧任务：agent 只能提议用过的仓库。 */
const withRepo = (s: Awaited<ReturnType<typeof serve>>) => {
  const repo = join(s.dir, 'repo')
  mkdirSync(repo)
  writeFileSync(join(repo, 'README.md'), '# demo\n')
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'init')
  const wf = s.conventions.resolve('standard')
  assert.ok(wf.ok)
  s.store.create({ id: 'old', request: '以前的任务', workflow: wf.workflow, workflowSource: wf.source, meta: { repo, worktree: '/w', branch: 'eos/old', baseSha: '0'.repeat(40) } }, 1)
  return repo
}

const proposingTask = (repo: () => string): McpScript => {
  let done = false
  return ({ results }) => {
    if (!done && results.length === 0) {
      done = true
      return { tool: `mcp__${MCP_NAME}__${PROPOSE_TASK_TOOL}`, args: { title: '加安装说明', repo: repo(), workflow: 'standard', request: '在 README 里加一节安装' } }
    }
    return { reply: '提了一个任务' }
  }
}

test('task proposals show on the page with their code and the used repos; creating needs the code, takes the edits, starts the task and records web', async () => {
  let repo = ''
  const s = await serve(() => proposingTask(() => repo))
  try {
    repo = withRepo(s)
    const lines = await s.say({ text: '建个任务' })
    const chat = (lines.at(-1) as { chat: string }).chat
    const v = await s.view(chat)
    assert.deepEqual(v.repos, [repo])
    const [t] = v.taskProposals
    assert.equal(t!.state, 'pending')
    assert.match(t!.code ?? '', /^[0-9a-f]{8}$/)
    const create = async (body: Record<string, unknown>) => (await (await s.post(`/api/chats/tasks/${t!.proposal.id}/create`, body)).json()) as CreateChatTaskResponse
    const missing = await create({})
    assert.ok(!missing.ok)
    assert.match(missing.error, /需要 confirm/)
    const wrong = await create({ confirm: '00000000' })
    assert.ok(!wrong.ok)
    assert.match(wrong.error, /确认码对不上/)
    const bad = await create({ confirm: t!.code, request: 42 })
    assert.ok(!bad.ok)
    assert.equal(s.started.length, 0)
    const ok = await create({ confirm: t!.code, request: '加一节安装和一节测试' })
    assert.ok(ok.ok, JSON.stringify(ok))
    assert.deepEqual(s.started, [ok.task], 'the task is started like one made on the new-task page')
    assert.equal(s.store.get(ok.task)!.request, '加一节安装和一节测试')
    const after = (await s.view(chat)).taskProposals[0]!
    assert.equal(after.state, 'created')
    assert.equal(after.proposal.created?.actor, 'web')
    assert.equal(after.code, undefined)
    const again = await create({ confirm: t!.code })
    assert.ok(!again.ok)
    assert.match(again.error, /已经创建过/)
  } finally {
    await s.close()
  }
})

test('revising from the page streams like any turn; the old proposal shows as replaced and cannot be saved', async () => {
  let revising = false
  const s = await serve(std => ({ results, prompt }) => {
    if (/重新提一版/.test(prompt)) revising = true
    if (results.length === 0)
      return { tool: propose, args: { kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, `description: ${revising ? '第二版' : '第一版'}`), rationale: '改说明' } }
    return { reply: '提了' }
  })
  try {
    const first = await s.say({ text: '改一下说明' })
    const chat = (first.at(-1) as { chat: string }).chat
    const old = (await s.view(chat)).proposals[0]!.proposal.id
    const bad = await s.say({ text: '改', revises: 'x' })
    assert.deepEqual(bad.at(-1), { type: 'done', ok: false, error: 'revises 必须是提议号' })
    const both = await s.say({ text: '改', revises: old, chat })
    assert.deepEqual(both.at(-1), { type: 'done', ok: false, error: '重提时不用给 chat：对话由提议决定' })
    const lines = await s.say({ text: '说明改成第二版', revises: old })
    assert.deepEqual(lines.at(-1), { type: 'done', ok: true, chat })
    const v = await s.view(chat)
    assert.equal(v.proposals[0]!.state, 'replaced')
    assert.equal(v.proposals[1]!.proposal.revises, old)
    const said = v.log.at(-2)
    assert.equal(said?.role === 'user' ? said.revises : undefined, old)
    const r = await s.save(old)
    assert.ok(!r.ok)
    assert.match(r.error, /已经有新的一版/)
  } finally {
    await s.close()
  }
})

test('dropping from the page: a dropped proposal cannot be saved or revised, a dropped task proposal cannot be created; the drop is recorded as web', async () => {
  let repo = ''
  const s = await serve(std => {
    let n = 0
    return ({ results }) => {
      if (results.length === 0 && n++ === 0)
        return { tool: propose, args: { kind: 'workflow', name: 'standard', content: std().replace(/^description: .*$/m, 'description: 新说明'), rationale: '改说明' } }
      if (results.length === 1 && n === 1) return { tool: `mcp__${MCP_NAME}__${PROPOSE_TASK_TOOL}`, args: { title: '加安装说明', repo, workflow: 'standard', request: '加一节安装' } }
      return { reply: '提了' }
    }
  })
  try {
    repo = withRepo(s)
    const lines = await s.say({ text: '改说明，再建个任务' })
    const chat = (lines.at(-1) as { chat: string }).chat
    const v = await s.view(chat)
    const p = v.proposals[0]!.proposal.id
    const t = v.taskProposals[0]!
    const drop = async (path: string) => (await (await s.post(path, {})).json()) as DropChatProposalResponse
    assert.deepEqual(await drop(`/api/chats/proposals/${p}/drop`), { ok: true })
    assert.deepEqual(await drop(`/api/chats/tasks/${t.proposal.id}/drop`), { ok: true })
    const again = await drop(`/api/chats/proposals/${p}/drop`)
    assert.ok(!again.ok)
    assert.match(again.error, /已经放弃了/)
    const after = await s.view(chat)
    assert.equal(after.proposals[0]!.state, 'dropped')
    assert.equal(after.proposals[0]!.proposal.dropped?.actor, 'web')
    assert.equal(after.taskProposals[0]!.state, 'dropped')
    const saved = await s.save(p)
    assert.ok(!saved.ok)
    assert.match(saved.error, /已经放弃了/)
    const created = (await (await s.post(`/api/chats/tasks/${t.proposal.id}/create`, { confirm: t.code })).json()) as CreateChatTaskResponse
    assert.ok(!created.ok)
    assert.match(created.error, /已经放弃了/)
    const revised = await s.say({ text: '再改', revises: p })
    assert.match((revised.at(-1) as { error: string }).error, /已经放弃了/)
    // 同源检查和别的写接口一样。
    const foreign = await s.post(`/api/chats/tasks/${t.proposal.id}/drop`, {}, 'http://evil.example')
    assert.notEqual(foreign.status, 200)
    assert.equal((await s.post('/api/chats/tasks/x/drop', {})).status, 404)
  } finally {
    await s.close()
  }
})

test('a task created from the page that cannot start still returns its id, with the reason as a warning', async () => {
  let repo = ''
  const s = await serve(() => proposingTask(() => repo))
  try {
    repo = withRepo(s)
    const lines = await s.say({ text: '建个任务' })
    const chat = (lines.at(-1) as { chat: string }).chat
    const t = (await s.view(chat)).taskProposals[0]!
    s.startFails.reason = '任务正在被进程 1 运行'
    const r = (await (await s.post(`/api/chats/tasks/${t.proposal.id}/create`, { confirm: t.code })).json()) as CreateChatTaskResponse
    assert.ok(r.ok, JSON.stringify(r))
    assert.ok(s.store.get(r.task) !== undefined, 'the task exists')
    assert.equal(r.warning, '任务已创建，但没能开始运行：任务正在被进程 1 运行')
    assert.equal((await s.view(chat)).taskProposals[0]!.proposal.created?.taskId, r.task)
  } finally {
    await s.close()
  }
})

test('dropping a task proposal while another process is creating from it is refused', async () => {
  let repo = ''
  const s = await serve(() => proposingTask(() => repo))
  try {
    repo = withRepo(s)
    const lines = await s.say({ text: '建个任务' })
    const chat = (lines.at(-1) as { chat: string }).chat
    const t = (await s.view(chat)).taskProposals[0]!
    const held = acquire(join(s.dir, 'locks'), `chat-task-${t.proposal.id}`)
    assert.ok(!('heldBy' in held))
    try {
      const r = (await (await s.post(`/api/chats/tasks/${t.proposal.id}/drop`, {})).json()) as DropChatProposalResponse
      assert.ok(!r.ok)
      assert.match(r.error, /正在被进程 \d+ 创建/)
    } finally {
      held.release()
    }
    assert.equal((await s.view(chat)).taskProposals[0]!.state, 'pending')
  } finally {
    await s.close()
  }
})

test('the list says what each chat got done; a workflow proposal shows its changed stages and the flow for the canvas', async () => {
  const s = await serve(std =>
    reading(() => ({ kind: 'workflow', name: 'standard', content: std().replace('maxRounds: 5\n    inputs: [spec]', 'maxRounds: 3\n    inputs: [spec]'), rationale: '评审最多 3 轮' })),
  )
  try {
    const done = (await s.say({ text: '评审改成 3 轮' })).at(-1) as Extract<ChatStreamLine, { type: 'done'; ok: true }>
    const p = (await s.view(done.chat)).proposals[0]!
    assert.equal(p.stages?.total, 5)
    assert.equal(p.stages?.changed, 1)
    assert.deepEqual(
      p.stages?.stages.filter(x => x.change !== 'same').map(x => [x.id, x.change, x.details]),
      [['review', 'modified', ['轮数 5 → 3']]],
    )
    assert.deepEqual(
      p.graph?.nodes.map(n => n.id),
      ['spec', 'build', 'test', 'review', 'deliver'],
    )
    assert.ok(p.graph?.edges.some(e => e.kind === 'back' && e.from === 'review' && e.to === 'spec'))
    assert.equal(p.fields, undefined)
    const list = async (archived = false) => (await (await fetch(`${s.base}/api/chats${archived ? '?archived=1' : ''}`)).json()) as ChatListItem[]
    assert.deepEqual((await list()).find(c => c.id === done.chat)?.outcome, ['提议修改工作流 standard，还没保存'])
    assert.equal((await s.save(p.proposal.id, { confirm: p.code })).ok, true)
    assert.deepEqual((await list()).find(c => c.id === done.chat)?.outcome, ['保存了工作流 standard 第 2 版'])
    // 保存之后仍和它基于的版本比：改了什么不变
    const saved = (await s.view(done.chat)).proposals[0]!
    assert.deepEqual([saved.state, saved.stages?.changed, saved.stages?.stages.find(x => x.id === 'review')?.details], ['saved', 1, ['轮数 5 → 3']])
  } finally {
    await s.close()
  }
})

test('archiving takes a chat off the list without touching it; an archived chat cannot be talked to until it is restored', async () => {
  const s = await serve(() => () => ({ reply: '好的' }))
  try {
    const chat = ((await s.say({ text: '你好' })).at(-1) as { chat: string }).chat
    const list = async (archived = false) => ((await (await fetch(`${s.base}/api/chats${archived ? '?archived=1' : ''}`)).json()) as ChatListItem[]).map(c => c.id)
    const act = async (what: string, id = chat) => {
      const res = await s.post(`/api/chats/${id}/${what}`, {})
      return [res.status, await res.json()] as const
    }
    assert.deepEqual(await act('archive'), [200, { ok: true }])
    assert.deepEqual([await list(), await list(true)], [[], [chat]])
    const v = await s.view(chat)
    assert.equal(v.log.length, 2, 'the record stays')
    assert.equal(typeof v.archivedAt, 'number')
    const refused = (await s.say({ chat, text: '还在吗' })).at(-1) as Extract<ChatStreamLine, { type: 'done' }>
    assert.ok(!refused.ok)
    assert.match(refused.error, /已经归档/)
    assert.equal((await s.view(chat)).log.length, 2, 'nothing appended')
    assert.deepEqual(await act('archive'), [200, { ok: true }], 'archiving twice is fine')
    assert.deepEqual(await act('restore'), [200, { ok: true }])
    assert.deepEqual([await list(), await list(true)], [[chat], []])
    assert.equal(((await s.say({ chat, text: '还在吗' })).at(-1) as { ok: boolean }).ok, true)
    assert.deepEqual(await act('archive', 'cnothere'), [404, { ok: false, error: '没有对话 cnothere' }])
    // 和别的写操作一样只接受同源的 JSON 请求
    const cross = await s.post(`/api/chats/${chat}/archive`, {}, 'https://evil.example')
    assert.equal(cross.status, 403)
    assert.deepEqual(await list(true), [])
  } finally {
    await s.close()
  }
})
