// 命令行的 eos chat：新建对话、接着说、列出历史对话、查看一个对话。src/cli.ts 只做接线。
import { outcomeOf } from './outcome.ts'
import type { Executor } from '../executor/types.ts'
import type { TraceEvent } from '../trace/types.ts'
import { Chats, type ChatOptions } from './chat.ts'
import { diffLines, fold } from '../workflow/diff.ts'
import type { CreateInput, Created } from '../runner/supervisor.ts'
import { createFromProposal, dropTaskProposal, viewTaskProposal } from './create.ts'
import { dropProposal, saveProposal, viewProposal } from './save.ts'
import type { ChatMessage, ProposalView, TaskInput, TaskProposalView } from './types.ts'

export const CHAT_HELP = `  eos chat new "<话>"                                     新建一个对话（对话 agent 能读平台的工作流、约定和任务，能提议修改约定、提议新任务，不能直接保存或创建）
  eos chat send <对话> "<话>"                              在对话里接着说
  eos chat list                                           列出历史对话（不含归档了的）
  eos chat archived                                       列出归档了的对话
  eos chat archive <对话>                                 归档一个对话：从列表里收起来，记录、提议和建过的任务都不动
  eos chat restore <对话>                                 恢复一个归档了的对话，可以接着说
  eos chat show <对话>                                    查看对话记录、用量，和 agent 的提议（与当前版本的差异）
  eos chat save <提议号> [--allow-permissions <确认码>] [--note "<备注>"]  确认保存一条提议，成为约定的新版本（涉及权限的要带 show 显示的确认码）
  eos chat revise <提议号> "<话>"                          请 agent 按这句话重新提一版这条提议，旧的那条不能再保存
  eos chat drop <提议号>                                    放弃一条提议（不保存）
  eos chat drop-task <任务提议号>                           放弃一条任务提议（不创建）
  eos chat create <任务提议号> --confirm <确认码> [--repo <仓库>] [--workflow <工作流>] [--request "<需求>"]  按任务提议创建任务并运行（确认码见 show；可以改这三项）`

const time = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, 19)

const line = (m: ChatMessage): string => {
  if (m.role === 'user') return `\n── ${time(m.at)} 你${m.revises === undefined ? '' : `（请 agent 按这句话重提提议 #${m.revises}）`}\n${m.text}`
  if (m.role === 'error') return `\n── ${time(m.at)} 没有回复\n${m.text}`
  const reads = m.call.reads.length === 0 ? '' : `\n（用了工具：${m.call.reads.map(r => `${r.tool}${r.isError ? '✗' : ''}`).join('、')}）`
  return `\n── ${time(m.at)} 助手 · ${(m.call.ms / 1000).toFixed(1)}s · 输入 ${m.call.usage.input} 输出 ${m.call.usage.output}${reads}\n${m.text}`
}

const KIND = { workflow: '工作流', template: 'Agent 模板' } as const

/** 一条提议：状态、理由、涉及的权限、和当前版本的差异（新建的显示全文）、怎么保存。状态和权限按现在的平台状态算（和保存同一个算法）。 */
const proposalText = (v: ProposalView): string => {
  const p = v.proposal
  const head = `  #${p.id}  ${KIND[p.kind]}「${p.name}」${p.baseVersion === undefined ? '（新建）' : `（修改，基于第 ${p.baseVersion} 版）`}`
  const state = {
    saved: () => `已保存为第 ${p.saved!.version} 版（${p.saved!.actor}，${time(p.saved!.at)}）`,
    voided: () => `已作废：${p.voided!}`,
    replaced: () => `已经有新的一版 #${p.replacedBy!}，不能保存`,
    dropped: () => `已放弃（${p.dropped!.actor}，${time(p.dropped!.at)}）`,
    unanswered: () => '所在的那一轮还没有回复，或者正在重提它（还在进行，或者没做完），现在不能保存',
    stale: () => `已过期：「${p.name}」现在是第 ${v.current?.version ?? '?'} 版，保存会被拒绝，请让 agent 重新提议`,
    pending: () => '待确认，还没有保存',
  }[v.state]()
  const out = [head, `      状态：${state}`, `      理由：${p.rationale}`]
  if (v.permissions.length > 0)
    out.push(`      ⚠⚠ 涉及权限改动（按现在的平台状态算）${v.code === undefined ? '' : `，保存时必须加 --allow-permissions ${v.code}`}：`, ...v.permissions.map(x => `        ⚠ ${x}`))
  if (v.state === 'pending' || v.state === 'stale') {
    const lines = v.current === undefined ? p.content.split('\n').map(text => ({ kind: 'add' as const, text })) : fold(diffLines(v.current.content, p.content))
    out.push(v.current === undefined ? '      全文（新建）：' : `      和当前第 ${v.current.version} 版的差异（+ 新增  - 删除）：`)
    for (const l of lines) out.push(l.kind === 'skip' ? `        … 省略 ${l.count} 行` : `        ${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '} ${l.text}`)
  }
  if (v.state === 'pending') out.push(`      保存：npm run eos -- chat save ${p.id}${v.code === undefined ? '' : ` --allow-permissions ${v.code}`}`)
  if (v.state === 'pending' || v.state === 'stale') out.push(`      重提：npm run eos -- chat revise ${p.id} "<要怎么改>"`, `      放弃：npm run eos -- chat drop ${p.id}`)
  return out.join('\n')
}

/** 一条任务提议：状态、三项、怎么创建。 */
const taskText = (v: TaskProposalView): string => {
  const p = v.proposal
  const state = {
    created: () => `已创建任务 ${p.created!.taskId}（${p.created!.actor}，${time(p.created!.at)}）`,
    dropped: () => `已放弃（${p.dropped!.actor}，${time(p.dropped!.at)}）`,
    voided: () => `已作废：${p.voided!}`,
    unanswered: () => '这一轮还没有回复（还在进行，或者没做完），现在不能创建',
    pending: () => '待确认，还没有创建',
  }[v.state]()
  const input = p.created?.input ?? p.input
  const out = [
    `  任务提议 #${p.id}  ${p.title}`,
    `      状态：${state}`,
    `      仓库：${input.repo}`,
    `      工作流：${input.workflow}`,
    '      需求：',
    ...input.request.split('\n').map(l => `        ${l}`),
  ]
  if (v.state === 'pending')
    out.push(`      创建：npm run eos -- chat create ${p.id} --confirm ${v.code}（要改的话加 --repo、--workflow、--request "<需求>"）`, `      放弃：npm run eos -- chat drop-task ${p.id}`)
  return out.join('\n')
}

/** 调用进行中显示 agent 在读什么：只显示工具名，不刷屏。 */
const progress = (say: (s: string) => void) => (_id: string, e: TraceEvent) => {
  if (e.kind === 'tool_start') say(`  … 读取 ${e.name}`)
}

export const chatCommand = async (
  args: string[],
  o: Omit<ChatOptions, 'executor' | 'onEvent'> & {
    executor: () => Executor
    say: (s: string) => void
    fail: (s: string) => never
    confirm?: string
    note?: string
    /** eos chat create 时人改过的项。 */
    edits?: Partial<TaskInput>
    /** eos chat create 的确认码。 */
    taskConfirm?: string
    /** 建任务并在本进程里运行它（和 eos run 一样）：make 用给它的 create 建任务，返回任务 id。 */
    runTask?: (make: (create: (input: CreateInput) => Promise<Created>) => Promise<string>) => Promise<void>
  },
): Promise<void> => {
  const [sub, ...rest] = args
  const usage = `用法：\n${CHAT_HELP}`
  // 只有 create 用这几个参数：别的子命令带了就报错，不悄悄忽略。
  if (sub !== 'create' && (Object.keys(o.edits ?? {}).length > 0 || o.taskConfirm !== undefined)) return o.fail(`--repo、--workflow、--request、--confirm 只用于 eos chat create\n${usage}`)
  if (sub !== 'save' && (o.confirm !== undefined || o.note !== undefined)) return o.fail(`--allow-permissions、--note 只用于 eos chat save\n${usage}`)
  if (sub === 'list' || sub === 'archived') {
    const all = o.chats.list(sub === 'archived')
    if (all.length === 0) return o.say(sub === 'archived' ? '没有归档了的对话' : '还没有对话')
    for (const c of all) {
      const outcome = outcomeOf(o.chats.proposals(c.id), o.chats.taskProposals(c.id), (kind, name) => o.data.store.convention(kind, name)?.version)
      o.say(o.redact(`${c.id}  ${time(c.updatedAt)}  ${String(c.messages).padStart(3)} 条  ${c.title}${outcome.length === 0 ? '' : `\n    ${outcome.join('；')}`}`))
    }
    return
  }
  if (sub === 'archive' || sub === 'restore') {
    const id = rest[0] ?? o.fail(`用法：eos chat ${sub} <对话>`)
    const ok = sub === 'archive' ? o.chats.archive(id, 'cli', o.now()) : o.chats.restore(id)
    if (!ok) return o.fail(`没有对话 ${id}`)
    return o.say(sub === 'archive' ? `已归档 ${id}：用 eos chat restore ${id} 恢复` : `已恢复 ${id}`)
  }
  if (sub === 'show') {
    const d = o.chats.detail(rest[0] ?? '') ?? o.fail(`没有对话 ${rest[0] ?? ''}`)
    o.say(`对话 ${d.id}：${d.title}`)
    for (const m of d.log) o.say(line(m))
    const proposals = o.chats.proposals(d.id)
    if (proposals.length > 0) o.say(`\n提议（agent 提的；只有用 eos chat save 确认之后才会保存）：`)
    // 经过 redact：提议记下之后平台才有的凭据值不会被打印出来（保存时也会被拒）。
    for (const p of proposals) o.say(`\n${o.redact(proposalText(viewProposal(p, o.data.store, o.conventions, o.chats)))}`)
    const tasks = o.chats.taskProposals(d.id)
    if (tasks.length > 0) o.say(`\n任务提议（agent 提的；只有用 eos chat create 确认之后才会创建）：`)
    for (const p of tasks) o.say(`\n${o.redact(taskText(viewTaskProposal(p, o.chats)))}`)
    const m = o.chats.metrics(d.id)
    return o.say(`\n用途 ${m.purpose}：${m.calls} 次调用（${m.failed} 次没有回复），读数据 ${m.reads} 次，输入 ${m.usage.input} 输出 ${m.usage.output}，agent ${(m.agentMs / 1000).toFixed(1)}s`)
  }
  if (sub === 'save') {
    const id = /^\d{1,15}$/.test(rest[0] ?? '') ? Number(rest[0]) : o.fail(`需要提议号（数字），见 eos chat show <对话>\n${usage}`)
    const r = saveProposal({
      store: o.data.store,
      chats: o.chats,
      conventions: o.conventions,
      redact: o.redact,
      id,
      actor: 'cli',
      ...(o.confirm === undefined ? {} : { confirm: o.confirm }),
      ...(o.note === undefined ? {} : { note: o.note }),
      now: o.now,
    })
    if (!r.ok) return o.fail(r.error)
    o.say(`已保存：${KIND[r.proposal.kind]}「${r.proposal.name}」第 ${r.version} 版（来自对话 ${r.proposal.chatId} 的提议 #${r.proposal.id}${r.permissions.length > 0 ? '，确认了权限改动' : ''}）`)
    for (const x of r.permissions) o.say(`  已确认：${x}`)
    return
  }
  if (sub === 'drop' || sub === 'drop-task') {
    const id = /^\d{1,15}$/.test(rest[0] ?? '') && rest.length === 1 ? Number(rest[0]) : o.fail(`需要${sub === 'drop' ? '提议号' : '任务提议号'}（数字），见 eos chat show <对话>\n${usage}`)
    const r = sub === 'drop' ? dropProposal({ chats: o.chats, id, actor: 'cli', now: o.now }) : dropTaskProposal({ chats: o.chats, dataDir: o.dataDir, id, actor: 'cli', now: o.now })
    if (!r.ok) return o.fail(r.error)
    return o.say(`已放弃${sub === 'drop' ? '提议' : '任务提议'} #${id}`)
  }
  if (sub === 'create') {
    const id = /^\d{1,15}$/.test(rest[0] ?? '') ? Number(rest[0]) : o.fail(`需要任务提议号（数字），见 eos chat show <对话>\n${usage}`)
    // 多出来的文字不能悄悄丢掉：人可能以为它是新的需求。
    if (rest.length > 1) return o.fail(`要改需求请用 --request "<需求>"\n${usage}`)
    const runTask = o.runTask ?? o.fail('这里不能建任务')
    return runTask(async create => {
      const r = await createFromProposal({
        chats: o.chats,
        create,
        dataDir: o.dataDir,
        redact: o.redact,
        id,
        actor: 'cli',
        ...(o.edits === undefined ? {} : { edits: o.edits }),
        ...(o.taskConfirm === undefined ? {} : { confirm: o.taskConfirm }),
        now: o.now,
      })
      if (!r.ok) return o.fail(r.error)
      o.say(`已创建任务 ${r.taskId}（来自对话 ${r.proposal.chatId} 的任务提议 #${r.proposal.id}），工作流 ${r.proposal.created!.input.workflow}`)
      return r.taskId
    })
  }
  if (sub !== 'new' && sub !== 'send' && sub !== 'revise') return o.fail(usage)
  const id = sub === 'new' ? undefined : (rest[0] ?? o.fail(usage))
  if (sub === 'revise' && !/^\d{1,15}$/.test(id ?? '')) return o.fail(`需要提议号（数字），见 eos chat show <对话>\n${usage}`)
  const text = (sub === 'new' ? rest : rest.slice(1)).join(' ')
  const ex = o.executor()
  let r
  try {
    const chats = new Chats({ ...o, executor: ex, onEvent: progress(o.say) })
    r = id === undefined ? await chats.start(text, 'cli') : sub === 'revise' ? await chats.revise(Number(id), text, 'cli') : await chats.send(id, text, 'cli')
  } finally {
    await ex.close()
  }
  if (!r.ok) return o.fail(r.chat === undefined ? r.error : `${r.error}\n对话：${r.chat.id}`)
  o.say(line(o.chats.log(r.chat.id).at(-1)!))
  o.say(`\n接着说：npm run eos -- chat send ${r.chat.id} "<话>"`)
}
