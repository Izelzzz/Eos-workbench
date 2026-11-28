import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Chats, MCP_NAME, type ChatOptions } from '../src/chat/chat.ts'
import { chatCommand } from '../src/chat/cli.ts'
import { createFromProposal, viewTaskProposal } from '../src/chat/create.ts'
import { PROPOSE_TOOL } from '../src/chat/proposals.ts'
import { saveProposal, viewProposal } from '../src/chat/save.ts'
import { ChatStore } from '../src/chat/store.ts'
import type { DataSource } from '../src/chat/tools.ts'
import { Conventions } from '../src/conventions/conventions.ts'
import { Store } from '../src/store/store.ts'
import { loadWorkflow } from '../src/workflow/templates.ts'
import { McpExecutor, type McpScript } from './mcp-executor.ts'

const dirs: string[] = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const platform = () => {
  const dir = mkdtempSync(join(tmpdir(), 'eos-revise-'))
  dirs.push(dir)
  const store = new Store(join(dir, 'eos.db'))
  const conventions = new Conventions(store)
  conventions.seed(1)
  const wf = loadWorkflow('standard', conventions.lookup())
  store.create({ id: 't1', request: '补测试', workflow: wf.workflow, workflowSource: wf.source, meta: { repo: '/r', worktree: '/w', branch: 'eos/t1', baseSha: '0'.repeat(40) } }, 1)
  const data: DataSource = { store, conventions, changes: () => ({ base: 'b', head: 'h', files: [], omitted: 0 }), now: () => 100 }
  const chats = new ChatStore(store.db)
  const redact = (s: string) => s
  const opts = (executor: McpExecutor): ChatOptions => ({ chats, data, conventions, executor, dataDir: dir, redact, now: () => 100 })
  const save = (id: number) => saveProposal({ store, chats, conventions, redact, id, actor: 'cli', now: () => 200 })
  const view = (id: number) => viewProposal(chats.proposal(id)!, store, conventions, chats)
  const standard = store.convention('workflow', 'standard')!.content
  return { dir, store, conventions, chats, data, redact, opts, save, view, standard }
}

const tool = `mcp__${MCP_NAME}__${PROPOSE_TOOL}`
const described = (yaml: string, d: string) => yaml.replace(/^description: .*$/m, `description: ${d}`)

/**
 * 假 agent：第一句提一版说明；重提的那一句（提示里有「重新提一版」）按 onRevise 做：提哪些、或者什么都不提、或者调一个平台以外的工具。
 * 记下每次收到的提示，用来核对重提的提示里有什么。
 */
const agent = (p: ReturnType<typeof platform>, onRevise: { tool: string; args: Record<string, unknown> }[]) => {
  const prompts: string[] = []
  const script: McpScript = ({ prompt, results }) => {
    if (results.length === 0) prompts.push(prompt)
    const list = /重新提一版/.test(prompt) ? onRevise : [{ tool, args: { kind: 'workflow', name: 'standard', content: described(p.standard, '第一版'), rationale: '改说明' } }]
    return results.length < list.length ? list[results.length]! : { reply: results.join('\n') || '好了' }
  }
  return { ex: new McpExecutor(script), prompts }
}

/** 先提一条，再对它说一句话重提。 */
const proposeThenRevise = async (p: ReturnType<typeof platform>, onRevise: { tool: string; args: Record<string, unknown> }[], text = '说明改成第二版') => {
  const a = agent(p, onRevise)
  const chats = new Chats(p.opts(a.ex))
  const first = await chats.start('改一下 standard 的说明', 'cli')
  assert.ok(first.ok, JSON.stringify(first))
  const old = p.chats.proposals(first.chat.id)[0]!
  const r = await chats.revise(old.id, text, 'cli')
  return { chats, chatId: first.chat.id, old, r, prompts: a.prompts }
}

test('revising: the agent gets the sentence and the old content; once it proposes the same convention again, the old proposal is replaced and cannot be saved', async () => {
  const p = platform()
  const second = described(p.standard, '第二版')
  const { chatId, old, r, prompts } = await proposeThenRevise(p, [{ tool, args: { kind: 'workflow', name: 'standard', content: second, rationale: '按你说的改' } }])
  assert.ok(r.ok, JSON.stringify(r))
  assert.match(prompts[1]!, new RegExp(`重新提一版提议 #${old.id}（工作流「standard」）：\\n\\n说明改成第二版`))
  assert.ok(prompts[1]!.includes('description: 第一版'), 'the old content is in the prompt')
  assert.match(r.reply, new RegExp(`代替提议 #${old.id}`))
  const [, fresh] = p.chats.proposals(chatId)
  assert.equal(fresh!.revises, old.id)
  assert.equal(fresh!.content, second)
  assert.equal(p.chats.proposal(old.id)!.replacedBy, fresh!.id)
  assert.equal(p.view(old.id).state, 'replaced')
  assert.equal(p.view(fresh!.id).state, 'pending')
  const log = p.chats.log(chatId)
  assert.deepEqual(log.at(-2), { seq: 3, at: 100, role: 'user', text: '说明改成第二版', actor: 'cli', revises: old.id }, 'the stored message is the sentence, marked as a revision')
  const s = p.save(old.id)
  assert.ok(!s.ok)
  assert.match(s.error, new RegExp(`已经有新的一版 #${fresh!.id}`))
  assert.ok(p.save(fresh!.id).ok)
})

test('a revision turn that proposes nothing (the agent asks first) or proposes something else leaves the old proposal pending', async () => {
  const p = platform()
  const asked = await proposeThenRevise(p, [])
  assert.ok(asked.r.ok)
  assert.equal(p.view(asked.old.id).state, 'pending')
  const q = platform()
  const reviewer = q.store.convention('template', 'reviewer')!.content.replace(/^description: .*$/m, 'description: 别的')
  const other = await proposeThenRevise(q, [{ tool, args: { kind: 'template', name: 'reviewer', content: reviewer, rationale: '顺手改' } }])
  assert.ok(other.r.ok)
  assert.equal(q.view(other.old.id).state, 'pending')
  assert.equal(q.chats.proposals(other.chatId).at(-1)!.revises, undefined, 'a proposal for another convention does not replace it')
})

test('a failed revision turn voids the new proposal and leaves the old one pending', async () => {
  const p = platform()
  const { chatId, old, r } = await proposeThenRevise(p, [
    { tool, args: { kind: 'workflow', name: 'standard', content: described(p.standard, '第二版'), rationale: '改' } },
    { tool: 'bash', args: { command: 'ls' } },
  ])
  assert.ok(!r.ok)
  const fresh = p.chats.proposals(chatId).at(-1)!
  assert.match(fresh.voided ?? '', /平台工具以外的工具/)
  assert.equal(p.view(old.id).state, 'pending')
  assert.ok(p.save(old.id).ok)
})

test('revising is refused for a proposal that is saved, voided, already replaced, missing, or in a chat with a turn still running', async () => {
  const p = platform()
  const { chats, old, r } = await proposeThenRevise(p, [{ tool, args: { kind: 'workflow', name: 'standard', content: described(p.standard, '第二版'), rationale: '改' } }])
  assert.ok(r.ok)
  const again = await chats.revise(old.id, '再改', 'cli')
  assert.ok(!again.ok)
  assert.match(again.error, /已经有新的一版/)
  const fresh = p.chats.proposals(old.chatId).at(-1)!
  assert.ok(p.save(fresh.id).ok)
  const saved = await chats.revise(fresh.id, '再改', 'cli')
  assert.ok(!saved.ok)
  assert.match(saved.error, /已经保存过/)
  const missing = await chats.revise(999, '改', 'cli')
  assert.ok(!missing.ok)
  assert.match(missing.error, /没有提议 #999/)
  const v = platform()
  const voided = await proposeThenRevise(v, [])
  v.chats.voidProposals(voided.old.call, '测试作废')
  const refused = await voided.chats.revise(voided.old.id, '改', 'cli')
  assert.ok(!refused.ok)
  assert.match(refused.error, /已作废，不能重提：测试作废/)
  const q = platform()
  const busy = await proposeThenRevise(q, [])
  // 对话里还有一轮没做完（例如平台在这一轮中途重启）：最后一条是用户的话。
  q.chats.append(busy.chatId, { at: 300, role: 'user', text: '下一句', actor: 'cli' })
  const tooEarly = viewProposal(busy.old, q.store, q.conventions, q.chats)
  assert.equal(tooEarly.state, 'unanswered')
})

test('while any turn of the chat has no reply yet, no earlier proposal can be saved and no task proposal created: that turn might revise or void them', async () => {
  const p = platform()
  const a = agent(p, [])
  const chats = new Chats(p.opts(a.ex))
  const first = await chats.start('改一下 standard 的说明', 'cli')
  assert.ok(first.ok)
  const prop = p.chats.proposals(first.chat.id)[0]!
  const task = p.chats.addTaskProposal({ chatId: first.chat.id, call: prop.call, title: '补测试', input: { repo: '/r', workflow: 'standard', request: '补测试' } }, 100)
  const code = viewTaskProposal(task, p.chats).code
  assert.ok(code !== undefined)
  p.chats.append(first.chat.id, { at: 300, role: 'user', text: '下一句', actor: 'cli' })
  const s = p.save(prop.id)
  assert.ok(!s.ok)
  assert.match(s.error, /对话还有一轮没有回复/)
  const c = await createFromProposal({ chats: p.chats, create: () => Promise.reject(new Error('不该建')), dataDir: p.dir, redact: p.redact, id: task.id, actor: 'cli', confirm: code, now: () => 300 })
  assert.ok(!c.ok)
  assert.match(c.error, /对话还有一轮没有回复/)
  // 这一轮有了回复之后照常可以保存。
  p.chats.append(first.chat.id, { at: 301, role: 'assistant', text: '好', call: { usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, ms: 1, reads: [] } })
  assert.ok(p.save(prop.id).ok)
})

test('eos chat revise asks the agent again; eos chat show marks the sentence and the replaced proposal, and offers revise only on open proposals', async () => {
  const p = platform()
  const a = agent(p, [{ tool, args: { kind: 'workflow', name: 'standard', content: described(p.standard, '第二版'), rationale: '改' } }])
  const out: string[] = []
  const run = (args: string[]) =>
    chatCommand(args, {
      chats: p.chats,
      data: p.data,
      conventions: p.conventions,
      executor: () => a.ex,
      dataDir: p.dir,
      redact: p.redact,
      now: () => 100,
      say: s => void out.push(s),
      fail: s => {
        throw new Error(s)
      },
    })
  await run(['new', '改一下 standard 的说明'])
  const chatId = p.chats.list()[0]!.id
  out.length = 0
  await run(['show', chatId])
  assert.match(out.join('\n'), /重提：npm run eos -- chat revise 1 "<要怎么改>"/)
  await run(['revise', '1', '说明改成', '第二版'])
  out.length = 0
  await run(['show', chatId])
  const text = out.join('\n')
  assert.match(text, /你（请 agent 按这句话重提提议 #1）\n说明改成 第二版/)
  assert.match(text, /#1 {2}工作流「standard」（修改，基于第 1 版）\n {6}状态：已经有新的一版 #2，不能保存/)
  assert.equal((text.match(/chat revise/g) ?? []).length, 1, 'only the new version offers revise')
  await assert.rejects(run(['revise', 'x', '改']), /需要提议号/)
})
