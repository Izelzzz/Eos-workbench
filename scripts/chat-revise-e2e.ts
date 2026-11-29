// 对话 agent 按一句话重提提议的端到端验证：真实的 dsh、平台 MCP 端点；经命令行请 agent 改 standard 工作流，再用 eos chat revise 说一句话请它重提。
// 核对：
// - 第一句之后记下了一条修改 standard 的提议，评审阶段的最多轮数是 3；
// - eos chat show 给出重提命令；eos chat revise 之后记下了同一个约定的新提议，它代替旧的那条，评审阶段的最多轮数是 2；
// - 旧的那条在 show 里显示「已经有新的一版」，eos chat save 保存它被拒绝；新的一版可以保存（只看 show 给出保存命令，不保存）；
// - 约定表一行都没变；平台持有的模型 key 不在对话记录、提议、对话 trace 和命令输出里。
// 用法：node --import tsx scripts/chat-revise-e2e.ts [--fake]
//   --fake：用假模型（不花钱，本地联调）。不加就是真实模型，报告写进 docs/e2e/chat-d2/report.json。
import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { PROPOSE_TOOL } from '../src/chat/proposals.ts'
import { Conventions } from '../src/conventions/conventions.ts'
import { Store } from '../src/store/store.ts'
import { parseWorkflow } from '../src/workflow/parse.ts'
import { startFakeModel } from './fake-model/server.ts'
import type { Reply, Request } from './fake-model/script.ts'

const ROOT = join(import.meta.dirname, '..')
const OUT = join(ROOT, '.eos', 'chat-revise-e2e')
const DATA = join(OUT, 'data')
const fake = process.argv.includes('--fake')
const KEY = fake ? 'fake-model-key-0123456789' : (process.env.DEEPSEEK_API_KEY ?? 'proxy-injected')
const ASK = '把 standard 工作流里评审阶段（review）的最多轮数从 5 改成 3，别的不动。读一下现有的 standard，改好后用提议工具提交。'
const REVISE = '审查改成两轮'

const git = (...a: string[]) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' })
const codeState = () => ({
  commit: git('rev-parse', 'HEAD').trim(),
  uncommitted: git('status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(l => l !== ''),
})

rmSync(OUT, { recursive: true, force: true })
mkdirSync(DATA, { recursive: true })
const atStart = codeState()
let standard = ''
{
  const store = new Store(join(DATA, 'eos.db'))
  new Conventions(store).seed(Date.now())
  standard = store.convention('workflow', 'standard')!.content
  store.close()
}
const conventionsDump = () => JSON.stringify(new DatabaseSync(join(DATA, 'eos.db')).prepare('SELECT * FROM conventions ORDER BY kind, name, version').all())
const before = conventionsDump()

/** 评审节点的 maxRounds 改成 n（假模型用）。 */
const reviewRounds = (n: number) => standard.replace(/(- id: review[\s\S]*?maxRounds: )5/, `$1${n}`)

// 假模型：第一句读 standard → 提 3 轮；重提的那一句（提示里有「重新提一版」）直接提 2 轮。
const script = (req: Request): Reply => {
  const done = req.messages.flatMap(m => m.content.filter(b => b.type === 'tool_result')).length
  const text = JSON.stringify(req.messages.at(-1))
  const tool = `mcp__eos__${PROPOSE_TOOL}`
  const revising = JSON.stringify(req.messages).includes('重新提一版')
  if (!revising) {
    if (done === 0) return { kind: 'tool', name: 'mcp__eos__get_convention', input: { kind: 'workflow', name: 'standard' } }
    if (done === 1) return { kind: 'tool', name: tool, input: { kind: 'workflow', name: 'standard', content: reviewRounds(3), rationale: '评审 5 轮太多' } }
    return { kind: 'text', text: '提议了 standard 的修改。' }
  }
  if (text.includes('重新提一版')) return { kind: 'tool', name: tool, input: { kind: 'workflow', name: 'standard', content: reviewRounds(2), rationale: '按你说的改成两轮' } }
  return { kind: 'text', text: '改成两轮了，重新提了一版。' }
}
const model = fake ? await startFakeModel(() => {}, script) : undefined

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'EOS_MODEL_BASE_URL' && k !== 'DEEPSEEK_BASE_URL' && k !== 'EOS_MASTER_KEY')),
  NODE_USE_ENV_PROXY: '1',
  DEEPSEEK_API_KEY: KEY,
  ...(model === undefined ? {} : { EOS_MODEL_BASE_URL: model.baseUrl }),
}
const run = promisify(execFile)
const outputs: string[] = []
const eos = async (...args: string[]) => {
  try {
    const { stdout } = await run(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'cli.ts'), ...args, '--data', DATA], { cwd: ROOT, env, encoding: 'utf8', timeout: 900_000 })
    outputs.push(stdout)
    return { code: 0, out: stdout }
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string }
    const out = `${x.stdout ?? ''}${x.stderr ?? ''}`
    outputs.push(out)
    return { code: 1, out }
  }
}

type Row = { id: number; content: string; voided: string | null; revises: number | null; replaced_by: number | null }
const db = () => new DatabaseSync(join(DATA, 'eos.db'))
const proposalsOf = (chat: string) => db().prepare('SELECT id, content, voided, revises, replaced_by FROM chat_proposals WHERE chat_id = ? ORDER BY id').all(chat) as Row[]
const roundsOf = (yaml: string | undefined): number | undefined => {
  if (yaml === undefined) return undefined
  const store = new Store(join(DATA, 'eos.db'))
  const w = parseWorkflow(yaml, new Conventions(store).lookup())
  store.close()
  if (!w.ok) return undefined
  const n = w.workflow.nodes.find(x => x.id === 'review') as { maxRounds?: number } | undefined
  return n?.maxRounds
}

const first = await eos('chat', 'new', ASK)
const id = /chat send (c[0-9a-z]+)/.exec(first.out)?.[1] ?? ''
const show = await eos('chat', 'show', id)
const old = proposalsOf(id).find(p => p.voided === null)
const revise = old === undefined ? { code: 1, out: '没有提议' } : await eos('chat', 'revise', String(old.id), REVISE)
const showAfter = await eos('chat', 'show', id)
await model?.close()
const after = proposalsOf(id)
const oldAfter = after.find(p => p.id === old?.id)
const fresh = after.find(p => p.id === oldAfter?.replaced_by)
const saveOld = old === undefined ? { code: 0, out: '' } : await eos('chat', 'save', String(old.id))

const messages = db().prepare('SELECT role, text, revises FROM chat_messages WHERE chat_id = ? ORDER BY seq').all(id) as { role: string; text: string; revises: number | null }[]
const chatTrace = db().prepare('SELECT event FROM chat_trace WHERE chat_id = ?').all(id) as { event: string }[]

const checks: [string, boolean, unknown][] = [
  ['第一句有回复，记下一条修改 standard 的提议，评审最多 3 轮', first.code === 0 && roundsOf(old?.content) === 3, { out: first.out.slice(-800), rounds: roundsOf(old?.content) }],
  ['eos chat show 给出重提命令', old !== undefined && show.out.includes(`chat revise ${old.id}`), undefined],
  ['eos chat revise 有回复，记下的话标明重提的是哪条', revise.code === 0 && messages.some(m => m.role === 'user' && m.text === REVISE && m.revises === old?.id), revise.out.slice(-800)],
  [
    '新的一版代替旧的：新提议记下代替的是哪条，评审最多 2 轮',
    fresh !== undefined && fresh.revises === old?.id && fresh.voided === null && roundsOf(fresh.content) === 2,
    after.map(p => ({ ...p, content: undefined, rounds: roundsOf(p.content) })),
  ],
  [
    'show 里旧的显示「已经有新的一版」，新的给出保存命令',
    oldAfter !== undefined && showAfter.out.includes(`已经有新的一版 #${fresh?.id}`) && showAfter.out.includes(`chat save ${fresh?.id}`),
    undefined,
  ],
  ['保存旧的那条被拒绝', saveOld.code !== 0 && saveOld.out.includes('已经有新的一版'), saveOld.out.slice(-300)],
  ['约定表一行都没变', conventionsDump() === before, undefined],
  ['平台持有的模型 key 不在对话记录、提议、对话 trace 和命令输出里', !JSON.stringify([messages, after, chatTrace]).includes(KEY) && !outputs.join('\n').includes(KEY), undefined],
]

const atEnd = codeState()
const report = {
  mode: fake ? 'fake-model' : 'real-model',
  ...atStart,
  commitAtEnd: atEnd.commit,
  chat: id,
  checks: checks.map(([name, ok, detail]) => ({ name, ok, ...(detail === undefined ? {} : { detail }) })),
  transcriptAfterRevise: showAfter.out,
}
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
if (!fake) {
  const evidence = join(ROOT, 'docs', 'e2e', 'chat-d2')
  mkdirSync(evidence, { recursive: true })
  writeFileSync(join(evidence, 'report.json'), JSON.stringify(report, null, 2))
}
for (const [name, ok] of checks) console.log(`${ok ? '✓' : '✗'} ${name}`)
console.log(`\n报告：${join(OUT, 'report.json')}`)
process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
