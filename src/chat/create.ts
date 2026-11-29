// 按对话里的任务提议建任务：唯一一条把 agent 的任务提议变成任务的路径，只由人触发（命令行 eos chat create，网页的 POST /api/chats/tasks/<n>/create）。
// agent 能触发的模块（端点、工具、提议、对话流程、存储）都不引用这个文件（tests/chat-tasks.test.ts 核对）。
// - 作废的、已经创建过的不建；提议所在的那一轮还没有回复的也不建：那一轮之后可能被作废，建了就撤不回。
// - 人可以改三项（仓库、工作流、需求）：改过的仓库不要求是用过的，和直接建任务一样由 Supervisor.create 检查。
// - 要带确认码（eos chat show 显示）：它是这条提议（号、标题、三项）加只存在平台数据库里的随机值的摘要。agent 看不到随机值，
//   不能在回答里给出一条能直接用的创建命令，人得先在 show 或网页上看过需求（确认码只在这两处给出，agent 读不到它们的输出）。人改的项不算进去：那是人自己写在命令里的。
// - 同一条提议同一时间只有一处在建（锁 chat-task-<号>）：建任务要克隆、建 worktree，可能要一会儿，两处同时点不能建出两个任务。
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { CreateInput, Created } from '../runner/supervisor.ts'
import { acquire } from '../runner/lock.ts'
import { settled } from './chat.ts'
import type { ChatStore } from './store.ts'
import type { ChatActor, TaskInput, TaskProposal, TaskProposalView } from './types.ts'

export type CreateOutcome = { ok: true; taskId: string; proposal: TaskProposal } | { ok: false; error: string }

/** 一条任务提议的确认码。salt 来自 ChatStore.taskConfirmSalt。 */
export const taskConfirmationCode = (salt: string, p: TaskProposal): string =>
  createHash('sha256')
    .update(JSON.stringify(['task', salt, p.id, p.title, p.input.repo, p.input.workflow, p.input.request]))
    .digest('hex')
    .slice(0, 8)

/** 一条任务提议现在的状态（命令行和网页共用）。可以创建时带上确认码（第一次会写库：生成随机值）。 */
export const viewTaskProposal = (p: TaskProposal, chats: ChatStore): TaskProposalView => {
  const state = p.created !== undefined ? 'created' : p.dropped !== undefined ? 'dropped' : p.voided !== undefined ? 'voided' : !settled(p, chats) ? 'unanswered' : 'pending'
  return { proposal: p, state, ...(state === 'pending' ? { code: taskConfirmationCode(chats.taskConfirmSalt(p.id), p) } : {}) }
}

export const createFromProposal = async (o: {
  chats: ChatStore
  /** 建任务（不运行）：Supervisor.create。 */
  create: (input: CreateInput) => Promise<Created>
  dataDir: string
  redact: (s: string) => string
  id: number
  actor: ChatActor
  /** 人在确认时改过的项；不给的用提议里的。 */
  edits?: Partial<TaskInput>
  /** eos chat show 显示的确认码。 */
  confirm?: string
  now: () => number
}): Promise<CreateOutcome> => {
  const lock = acquire(join(o.dataDir, 'locks'), `chat-task-${o.id}`)
  if ('heldBy' in lock) return { ok: false, error: `任务提议 #${o.id} 正在被进程 ${lock.heldBy} 创建` }
  try {
    const p = o.chats.taskProposal(o.id)
    if (p === undefined) return { ok: false, error: `没有任务提议 #${o.id}` }
    const v = viewTaskProposal(p, o.chats)
    if (v.state === 'created') return { ok: false, error: `任务提议 #${p.id} 已经创建过任务 ${p.created!.taskId}` }
    if (v.state === 'voided') return { ok: false, error: `任务提议 #${p.id} 已作废，不能创建：${p.voided!}` }
    if (v.state === 'dropped') return { ok: false, error: `任务提议 #${p.id} 已经放弃了，不能创建` }
    if (v.state === 'unanswered') return { ok: false, error: `任务提议 #${p.id} 所在的那一轮还没有回复（还在进行，或者没做完），不能创建：等这一轮结束再看` }
    if (o.confirm !== v.code)
      return {
        ok: false,
        error: `${o.confirm === undefined ? '要带确认码才能创建' : '确认码对不上'}：先看过任务提议 #${p.id}（命令行 eos chat show ${p.chatId}，或网页上的对话），再用那里给的确认码创建`,
      }
    const input: TaskInput = { ...p.input, ...o.edits }
    if (o.redact(input.request) !== input.request) return { ok: false, error: '需求里有凭据值：需求会以明文交给任务里的 agent，不能创建' }
    const created = await o.create({ ...input, origin: `来自对话 ${p.chatId} 的任务提议 #${p.id}` })
    if (!created.ok) return created
    // 锁保证没有别处在建；作废只发生在那一轮没有回复时，上面已经核对过那一轮有回复。
    if (!o.chats.markTaskCreated(p.id, { taskId: created.id, actor: o.actor, at: o.now(), input })) throw new Error(`任务 ${created.id} 已创建，但没能记到任务提议 #${p.id} 上`)
    return { ok: true, taskId: created.id, proposal: o.chats.taskProposal(p.id)! }
  } finally {
    lock.release()
  }
}

export type DropTaskOutcome = { ok: true; proposal: TaskProposal } | { ok: false; error: string }

/** 人放弃一条任务提议（「不创建」）。和创建用同一把锁：正在按它建任务时不能放弃。 */
export const dropTaskProposal = (o: { chats: ChatStore; dataDir: string; id: number; actor: ChatActor; now: () => number }): DropTaskOutcome => {
  const lock = acquire(join(o.dataDir, 'locks'), `chat-task-${o.id}`)
  if ('heldBy' in lock) return { ok: false, error: `任务提议 #${o.id} 正在被进程 ${lock.heldBy} 创建` }
  try {
    const p = o.chats.taskProposal(o.id)
    if (p === undefined) return { ok: false, error: `没有任务提议 #${o.id}` }
    if (p.created !== undefined) return { ok: false, error: `任务提议 #${p.id} 已经创建过任务 ${p.created.taskId}` }
    if (p.dropped !== undefined) return { ok: false, error: `任务提议 #${p.id} 已经放弃了` }
    if (p.voided !== undefined) return { ok: false, error: `任务提议 #${p.id} 已作废：${p.voided}` }
    if (!settled(p, o.chats)) return { ok: false, error: `任务提议 #${p.id} 所在的那一轮还没有回复：等这一轮结束再放弃` }
    if (!o.chats.markTaskDropped(p.id, { actor: o.actor, at: o.now() })) return { ok: false, error: `任务提议 #${p.id} 刚刚被别处处理过，没有放弃` }
    return { ok: true, proposal: o.chats.taskProposal(p.id)! }
  } finally {
    lock.release()
  }
}
