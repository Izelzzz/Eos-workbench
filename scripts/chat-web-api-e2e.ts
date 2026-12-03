// 对话的网页接口端到端验证：真实的 dsh、平台 MCP 端点、eos web；全程只用 HTTP 接口（新对话页之后用的就是这些接口）。
// 核对：
// - POST /api/chats 一句话里请 agent 提一个任务、一处工作流修改：按行推送了读取，任务提议带确认码，视图里有用过的仓库；
// - POST /api/chats 带 revises 重提：旧的变成已有新的一版，新的记下代替的是哪条；
// - 放弃新的一版：之后保存被拒；
// - 按任务提议建任务：不带确认码被拒；带确认码、改了需求后建成、开始运行，操作人 web，meta 记下来源；之后立刻中止（不让任务跑下去花钱）；
// - 提议带上改了什么：standard 只改了评审一个阶段（轮数 5 → 3），带画板用的流程图；
// - 对话列表写出办成了什么（建了这个任务）；归档后不在列表里、在归档列表里，不能接着说；恢复后回到列表；
// - 别的来源（Origin）的写请求被拒；约定表一行都没变；模型 key 不在任何响应和数据库的对话表里。
// 用法：node --import tsx scripts/chat-web-api-e2e.ts [--fake]
//   --fake：用假模型。不加就是真实模型，报告写进 docs/e2e/chat-f1/report.json。
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { PROPOSE_TOOL } from '../src/chat/proposals.ts'
import { PROPOSE_TASK_TOOL } from '../src/chat/tasks.ts'
import { Conventions } from '../src/conventions/conventions.ts'
import { Store } from '../src/store/store.ts'
import type { ChatListItem, ChatStreamLine, ChatView, CreateChatTaskResponse, DropChatProposalResponse, SaveChatProposalResponse } from '../src/web/types.ts'
import { startFakeModel } from './fake-model/server.ts'
import type { Reply, Request } from './fake-model/script.ts'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, '.eos', 'chat-web-api-e2e')
const DATA = join(OUT, 'data')
const fake = process.argv.includes('--fake')
const KEY = fake ? 'fake-model-key-0123456789' : (process.env.DEEPSEEK_API_KEY ?? 'proxy-injected')
const port = 43931
const base = `http://127.0.0.1:${port}`
const ASK =
  '做两件事：1）在 demo 仓库建一个任务，给 README.md 加一节「安装」，用 standard 工作流（仓库先用 list_repos 查）；2）把 standard 工作流评审阶段（review）的最多轮数从 5 改成 3，别的不动，读一下现有的 standard 再用提议工具提交。'
const REVISE = '审查改成两轮'
const EDITED = '在 README.md 里加一节「安装」，写清楚怎么安装依赖。'

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
const codeState = () => ({
  commit: git(ROOT, 'rev-parse', 'HEAD').trim(),
  uncommitted: git(ROOT, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(l => l !== ''),
})

rmSync(OUT, { recursive: true, force: true })
mkdirSync(DATA, { recursive: true })
const atStart = codeState()
const demo = join(OUT, 'demo')
mkdirSync(demo)
writeFileSync(join(demo, 'README.md'), '# demo\n')
git(demo, 'init', '-q', '-b', 'main')
git(demo, 'add', '-A')
git(demo, '-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-q', '-m', 'init')
let standard = ''
{
  const store = new Store(join(DATA, 'eos.db'))
  const conventions = new Conventions(store)
  conventions.seed(Date.now())
  const wf = conventions.resolve('standard')
  if (!wf.ok) throw new Error(wf.error)
  standard = store.convention('workflow', 'standard')!.content
  store.create({ id: 't-old', request: '以前的任务', workflow: wf.workflow, workflowSource: wf.source, meta: { repo: demo, worktree: '/w', branch: 'eos/t-old', baseSha: '0'.repeat(40) } }, 1)
  store.close()
}
const conventionsDump = () => JSON.stringify(new DatabaseSync(join(DATA, 'eos.db')).prepare('SELECT * FROM conventions ORDER BY kind, name, version').all())
const before = conventionsDump()

// 假模型：第一句列仓库 → 提任务 → 提 3 轮；重提时提 2 轮。任务开始运行后（别的调用）直接回一句话。
const rounds = (n: number) => standard.replace(/(- id: review[\s\S]*?maxRounds: )5/, `$1${n}`)
const script = (req: Request): Reply => {
  const all = JSON.stringify(req.messages)
  if (!all.includes('mcp__eos') && !all.includes(ASK.slice(0, 10)) && !all.includes('重新提一版')) return { kind: 'text', text: '好' }
  const done = req.messages.flatMap(m => m.content.filter(b => b.type === 'tool_result')).length
  if (JSON.stringify(req.messages.at(-1)).includes('重新提一版'))
    return { kind: 'tool', name: `mcp__eos__${PROPOSE_TOOL}`, input: { kind: 'workflow', name: 'standard', content: rounds(2), rationale: '改成两轮' } }
  if (all.includes('重新提一版')) return { kind: 'text', text: '重新提了一版。' }
  if (done === 0) return { kind: 'tool', name: 'mcp__eos__list_repos', input: {} }
  if (done === 1) return { kind: 'tool', name: `mcp__eos__${PROPOSE_TASK_TOOL}`, input: { title: '加安装说明', repo: demo, workflow: 'standard', request: '在 README.md 里加一节「安装」' } }
  if (done === 2) return { kind: 'tool', name: `mcp__eos__${PROPOSE_TOOL}`, input: { kind: 'workflow', name: 'standard', content: rounds(3), rationale: '5 轮太多' } }
  return { kind: 'text', text: '提了一个任务和一处修改。' }
}
const model = fake ? await startFakeModel(() => {}, script) : undefined

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'EOS_MODEL_BASE_URL' && k !== 'DEEPSEEK_BASE_URL' && k !== 'EOS_MASTER_KEY')),
  NODE_USE_ENV_PROXY: '1',
  DEEPSEEK_API_KEY: KEY,
  ...(model === undefined ? {} : { EOS_MODEL_BASE_URL: model.baseUrl }),
}
const web = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), 'web', '--data', DATA, '--port', String(port)], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
let serverOut = ''
web.stdout.on('data', d => (serverOut += String(d)))
web.stderr.on('data', d => (serverOut += String(d)))
const responses: string[] = []

const checks: [string, boolean, unknown?][] = []
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push([name, ok, detail])
  console.log(`${ok ? '✓' : '✗'} ${name}`)
}
const post = async (path: string, body: unknown, origin = base) => {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
  const text = await res.text()
  responses.push(text)
  return { status: res.status, text }
}
const say = async (body: Record<string, unknown>) =>
  (await post('/api/chats', body)).text
    .split('\n')
    .filter(l => l !== '')
    .map(l => JSON.parse(l) as ChatStreamLine)
const view = async (id: string) => {
  const text = await (await fetch(`${base}/api/chats/${id}`)).text()
  responses.push(text)
  return JSON.parse(text) as ChatView
}
const roundsOf = (yaml: string | undefined) => (yaml === undefined ? undefined : Number(/- id: review[\s\S]*?maxRounds: (\d+)/.exec(yaml)?.[1]))

let task: string | undefined
try {
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(`${base}/api/chats`)
      break
    } catch {
      await sleep(500)
    }
  }
  const first = await say({ text: ASK })
  const end = first.at(-1) as { type: 'done'; ok: boolean; chat?: string }
  const chat = end.chat ?? ''
  check(
    '第一句：按行推送了读取，最后一行成功',
    end.ok && first.some(l => l.type === 'read'),
    first.map(l => l.type),
  )
  const v1 = await view(chat)
  const t = v1.taskProposals.find(x => x.state === 'pending')
  const p0 = v1.proposals.find(x => x.state === 'pending')
  check('视图里有待确认的任务提议（带确认码、仓库是 demo）和用过的仓库', t !== undefined && /^[0-9a-f]{8}$/.test(t.code ?? '') && t.proposal.input.repo === demo && v1.repos.includes(demo), {
    taskProposals: v1.taskProposals.map(x => ({ state: x.state, input: x.proposal.input })),
    repos: v1.repos,
  })
  check(
    '视图里有待确认的 standard 修改，评审 3 轮',
    p0 !== undefined && roundsOf(p0.proposal.content) === 3,
    v1.proposals.map(x => ({ id: x.proposal.id, state: x.state, rounds: roundsOf(x.proposal.content) })),
  )
  const changed = p0?.stages?.stages.filter(x => x.change !== 'same')
  check(
    '提议带上改了什么：只改了评审一个阶段（轮数 5 → 3），带流程图（有评审回到开发的回头线）',
    p0?.stages?.changed === 1 && changed?.[0]?.id === 'review' && (changed[0].details.includes('轮数 5 → 3') ?? false) && p0.graph?.edges.some(e => e.kind === 'back' && e.from === 'review') === true,
    { stages: p0?.stages, graph: p0?.graph?.nodes.map(n => n.id) },
  )

  const revised = p0 === undefined ? [] : await say({ text: REVISE, revises: p0.proposal.id })
  const v2 = await view(chat)
  const old = v2.proposals.find(x => x.proposal.id === p0?.proposal.id)
  const fresh = v2.proposals.find(x => x.proposal.revises === p0?.proposal.id)
  check(
    '带 revises 重提：旧的变成已有新的一版，新的记下代替的是哪条、评审 2 轮',
    (revised.at(-1) as { ok?: boolean } | undefined)?.ok === true && old?.state === 'replaced' && old.proposal.replacedBy === fresh?.proposal.id && roundsOf(fresh?.proposal.content) === 2,
    v2.proposals.map(x => ({ id: x.proposal.id, state: x.state, revises: x.proposal.revises, rounds: roundsOf(x.proposal.content) })),
  )

  const dropped = fresh === undefined ? undefined : (JSON.parse((await post(`/api/chats/proposals/${fresh.proposal.id}/drop`, {})).text) as DropChatProposalResponse)
  const saveDropped = fresh === undefined ? undefined : (JSON.parse((await post(`/api/chats/proposals/${fresh.proposal.id}/save`, {})).text) as SaveChatProposalResponse)
  const v3 = await view(chat)
  check(
    '放弃新的一版：状态是已放弃（web），保存被拒',
    dropped?.ok === true && v3.proposals.find(x => x.proposal.id === fresh?.proposal.id)?.state === 'dropped' && saveDropped?.ok === false && /已经放弃了/.test(saveDropped.error),
    { dropped, saveDropped },
  )

  const foreign = t === undefined ? { status: 0 } : await post(`/api/chats/tasks/${t.proposal.id}/create`, { confirm: t.code }, 'http://evil.example')
  const noCode = t === undefined ? undefined : (JSON.parse((await post(`/api/chats/tasks/${t.proposal.id}/create`, {})).text) as CreateChatTaskResponse)
  check('别的来源的建任务请求被拒；不带确认码被拒', foreign.status !== 200 && noCode?.ok === false, { foreign: foreign.status, noCode })
  const created = t === undefined ? undefined : (JSON.parse((await post(`/api/chats/tasks/${t.proposal.id}/create`, { confirm: t.code, request: EDITED })).text) as CreateChatTaskResponse)
  task = created?.ok === true ? created.task : undefined
  // 建好就开始运行了：立刻中止，不让任务跑下去。
  const aborted = task === undefined ? undefined : await post(`/api/tasks/${task}/abort`, {})
  const v4 = await view(chat)
  const after = v4.taskProposals.find(x => x.proposal.id === t?.proposal.id)
  check(
    '带确认码、改了需求后建成，提议记下建成的任务、操作人 web',
    created?.ok === true && after?.state === 'created' && after.proposal.created?.actor === 'web' && after.proposal.created.taskId === task,
    { created, after: after?.proposal.created },
  )
  check('中止了刚建的任务', aborted?.status === 200, aborted)

  const list = async (archived = false) => {
    const text = await (await fetch(`${base}/api/chats${archived ? '?archived=1' : ''}`)).text()
    responses.push(text)
    return JSON.parse(text) as ChatListItem[]
  }
  const item = (await list()).find(c => c.id === chat)
  check('对话列表写出办成了什么：建了这个任务', task !== undefined && (item?.outcome.includes(`建了任务 ${task}`) ?? false), item?.outcome)
  const archived = await post(`/api/chats/${chat}/archive`, {})
  const refused = (await say({ chat, text: '还在吗' })).at(-1) as { ok?: boolean; error?: string } | undefined
  check(
    '归档：不在列表里、在归档列表里；不能接着说',
    archived.status === 200 && !(await list()).some(c => c.id === chat) && (await list(true)).some(c => c.id === chat) && refused?.ok === false && /已经归档/.test(refused.error ?? ''),
    { archived: archived.text, refused },
  )
  const restored = await post(`/api/chats/${chat}/restore`, {})
  check('恢复：回到列表里，记录还在', restored.status === 200 && (await list()).some(c => c.id === chat) && (await view(chat)).log.length === v4.log.length, restored.text)
} finally {
  web.kill('SIGTERM')
  await sleep(1000)
  await model?.close()
}

const store = new Store(join(DATA, 'eos.db'))
const row = task === undefined ? undefined : store.get(task)
const meta = task === undefined ? undefined : store.meta(task)
check('任务用的是改过的需求，meta 记下来源', row?.request === EDITED && /^来自对话 c[0-9a-z]+ 的任务提议 #\d+$/.test(meta?.origin ?? ''), {
  request: row?.request,
  origin: meta?.origin,
  status: row?.status,
})
store.close()
check('约定表一行都没变', conventionsDump() === before)
const db = new DatabaseSync(join(DATA, 'eos.db'))
const chatTables = JSON.stringify(['chat_messages', 'chat_trace', 'chat_proposals', 'chat_task_proposals'].map(t => db.prepare(`SELECT * FROM ${t}`).all()))
check('模型 key 不在任何接口响应和对话的表里', !responses.join('\n').includes(KEY) && !chatTables.includes(KEY))

const atEnd = codeState()
const report = {
  mode: fake ? 'fake-model' : 'real-model',
  ...atStart,
  commitAtEnd: atEnd.commit,
  checks: checks.map(([name, ok, detail]) => ({ name, ok, ...(detail === undefined ? {} : { detail }) })),
  serverOutput: serverOut.split(KEY).join('***').slice(-4000),
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
if (!fake) {
  const evidence = join(ROOT, 'docs', 'e2e', 'chat-f1')
  mkdirSync(evidence, { recursive: true })
  writeFileSync(join(evidence, 'report.json'), JSON.stringify(report, null, 2))
}
console.log(`\n报告：${join(OUT, 'report.json')}`)
process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
