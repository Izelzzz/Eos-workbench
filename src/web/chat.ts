// 网页的对话：列表、查看、发话和重提（按步推送进度）、保存或放弃提议、按任务提议建任务或放弃。和命令行 eos chat 用同一套 Chats、ChatStore、save.ts 和 create.ts。
// 提议表和约定表必须用同一个数据库连接（save.ts 在一个事务里写两张表）：ChatStore 由这里从 store.db 建，不从外面传进来。
import { Chats, ours } from '../chat/chat.ts'
import { createFromProposal, dropTaskProposal, viewTaskProposal } from '../chat/create.ts'
import { dropProposal, saveProposal, viewProposal, type SaveOutcome } from '../chat/save.ts'
import { ChatStore } from '../chat/store.ts'
import type { DataSource } from '../chat/tools.ts'
import type { Conventions } from '../conventions/conventions.ts'
import { redactDeep } from '../credentials/redact.ts'
import type { Executor, ExecutorCheck, Routing } from '../executor/types.ts'
import { usedRepos } from '../chat/tasks.ts'
import type { TaskInput } from '../chat/types.ts'
import type { CreateInput, Created, Started } from '../runner/supervisor.ts'
import type { Store } from '../store/store.ts'
import type { TraceEvent } from '../trace/types.ts'
import type { ArchiveChatResponse, ChatListItem, ChatStreamLine, ChatView, CreateChatTaskResponse, DropChatProposalResponse, ProposalChanges } from './types.ts'
import { outcomeOf } from '../chat/outcome.ts'
import type { ProposalView } from '../chat/types.ts'
import { flowGraph, templateChanges, workflowChanges } from '../workflow/changes.ts'
import { parseTemplate } from '../workflow/agent.ts'
import { parseWorkflow } from '../workflow/parse.ts'
import type { TemplateLookup } from '../workflow/types.ts'

/** 一个 trace 事件 → 推给页面的一行进度；不需要显示的返回 undefined。工具的返回内容不推（可能很长，读完的结果在回复里）。 */
export const streamLine = (e: TraceEvent): ChatStreamLine | undefined => {
  if (e.kind === 'tool_start') return { type: 'read', id: e.id, tool: ours(e.name) ?? e.name, args: e.args.slice(0, 500) }
  if (e.kind === 'tool_end' && e.isError) return { type: 'read_failed', id: e.id }
  if (e.kind === 'model' && e.text.trim() !== '') return { type: 'text', text: e.text }
  return undefined
}

/**
 * 提议改了什么（见 WebChats.changesOf）。base：提议基于的那个版本的内容，新建的提议没有。
 * 提议本身解析不了：什么都不给。基于的版本找不到或解析不了（例如它引用的模板后来删了）：只给流程图，不给改动，免得把「修改」说成「新建」
 */
export const proposalChanges = (p: { kind: ProposalView['proposal']['kind']; content: string; baseVersion?: number }, base: string | undefined, lookup: TemplateLookup): ProposalChanges => {
  const isNew = p.baseVersion === undefined
  if (p.kind === 'workflow') {
    const after = parseWorkflow(p.content, lookup)
    if (!after.ok) return {}
    const graph = flowGraph(after.workflow)
    if (isNew) return { stages: workflowChanges(undefined, after.workflow), graph }
    const before = base === undefined ? undefined : parseWorkflow(base, lookup)
    return before?.ok === true ? { stages: workflowChanges(before.workflow, after.workflow), graph } : { graph }
  }
  const after = parseTemplate(p.content)
  if (!after.ok) return {}
  if (isNew) return { fields: templateChanges(undefined, after.template) }
  const before = base === undefined ? undefined : parseTemplate(base)
  return before?.ok === true ? { fields: templateChanges(before.template, after.template) } : {}
}

export class WebChats {
  readonly chats: ChatStore
  constructor(
    private readonly o: {
      store: Store
      conventions: Conventions
      executor: Executor
      checkExecutor?: ExecutorCheck
      routing?: Routing
      dataDir: string
      redact: (s: string) => string
      changes: DataSource['changes']
      now: () => number
      /** 建任务（Supervisor.create）和开始运行（Supervisor.start）：按任务提议建任务时用，和「新建任务」页同一条路径。 */
      createTask: (input: CreateInput) => Promise<Created>
      startTask: (id: string) => Started
    },
  ) {
    this.chats = new ChatStore(o.store.db)
  }

  private flow(onEvent?: (e: TraceEvent) => void): Chats {
    const data: DataSource = { store: this.o.store, conventions: this.o.conventions, changes: this.o.changes, now: this.o.now }
    return new Chats({ ...this.o, chats: this.chats, data, ...(onEvent === undefined ? {} : { onEvent: (_id, e) => onEvent(e) }) })
  }

  /** 对话列表，每个带上办成了什么（outcomeOf）；archived 时只列归档了的。 */
  list(archived = false): ChatListItem[] {
    return redactDeep(
      this.chats.list(archived).map(c => ({ ...c, outcome: outcomeOf(this.chats.proposals(c.id), this.chats.taskProposals(c.id), (kind, name) => this.o.store.convention(kind, name)?.version) })),
      this.o.redact,
    )
  }

  /** 归档（archive 为 true）或恢复一个对话，操作人记成 web。 */
  archive(id: string, archive: boolean): ArchiveChatResponse {
    const ok = archive ? this.chats.archive(id, 'web', this.o.now()) : this.chats.restore(id)
    return ok ? { ok: true } : { ok: false, error: `没有对话 ${id}` }
  }

  /** 提议基于的那个版本的内容（新建的没有）：和它比，才是这条提议自己改的；保存之后、别人又存了新版本之后都不变 */
  private baseContent(v: ProposalView): string | undefined {
    const p = v.proposal
    return p.baseVersion === undefined ? undefined : this.o.store.convention(p.kind, p.name, p.baseVersion)?.content
  }

  /**
   * 提议改了什么和画板用的流程图：和提议基于的版本比（不是现在的最新版本），按现在的平台状态解析（解析不了的不给，卡片上只显示说明）。
   * 工作流按阶段列出改动；模板按字段列出改动。
   */
  private changesOf(v: ProposalView): ProposalChanges {
    return proposalChanges(v.proposal, this.baseContent(v), this.o.conventions.lookup())
  }

  /** 对话记录、提议（按现在的平台状态算状态和权限）和用量。 */
  detail(id: string): ChatView | undefined {
    const d = this.chats.detail(id)
    if (d === undefined) return undefined
    // 整个视图都经过遮蔽：记录里可能有平台在那之后才持有的凭据值（例如用户把 key 贴进对话、之后又存成凭据）。
    const proposals = this.chats.proposals(id).map(p => {
      const v = viewProposal(p, this.o.store, this.o.conventions, this.chats)
      return { ...v, ...this.changesOf(v) }
    })
    const taskProposals = this.chats.taskProposals(id).map(p => viewTaskProposal(p, this.chats))
    const repos = usedRepos(this.o.store).map(r => r.repo)
    return redactDeep({ ...d, proposals, taskProposals, repos, metrics: this.chats.metrics(id) }, this.o.redact)
  }

  /** 新建对话（不给 chat）或在对话里接着说。进度经 emit 一行行推出去，最后一行是结果。 */
  async send(body: Record<string, unknown>, emit: (line: ChatStreamLine) => void): Promise<void> {
    if (typeof body.text !== 'string') return emit({ type: 'done', ok: false, error: '需要 text（要说的话）' })
    if (body.chat !== undefined && typeof body.chat !== 'string') return emit({ type: 'done', ok: false, error: 'chat 必须是对话 id' })
    if (body.revises !== undefined && !(Number.isSafeInteger(body.revises) && (body.revises as number) > 0)) return emit({ type: 'done', ok: false, error: 'revises 必须是提议号' })
    // 重提在提议所在的对话里进行：同时给 chat 时可能指向另一个对话，不猜，直接拒绝。
    if (body.revises !== undefined && body.chat !== undefined) return emit({ type: 'done', ok: false, error: '重提时不用给 chat：对话由提议决定' })
    const flow = this.flow(e => {
      const line = streamLine(e)
      if (line !== undefined) emit(line)
    })
    let r
    try {
      r =
        body.revises !== undefined
          ? await flow.revise(body.revises as number, body.text, 'web')
          : body.chat === undefined
            ? await flow.start(body.text, 'web')
            : await flow.send(body.chat, body.text, 'web')
    } catch (e) {
      // 推送已经开始（响应头发出去了），出错也只能作为最后一行告诉页面。
      return emit({ type: 'done', ok: false, error: `这一轮出错了：${this.o.redact((e as Error).message)}` })
    }
    emit(r.ok ? { type: 'done', ok: true, chat: r.chat.id } : { type: 'done', ok: false, error: r.error, ...(r.chat === undefined ? {} : { chat: r.chat.id }) })
  }

  /** 保存一条提议：和命令行的 eos chat save 同一条路径，操作人记成 web。confirm 是页面上显示的确认码（等于 --allow-permissions）。 */
  save(id: number, body: Record<string, unknown>): SaveOutcome {
    if (body.confirm !== undefined && typeof body.confirm !== 'string') return { ok: false, error: 'confirm 必须是确认码' }
    if (body.note !== undefined && typeof body.note !== 'string') return { ok: false, error: 'note 必须是文字' }
    // 和 detail 一样经过遮蔽（错误说明和权限清单里不该有凭据值，这里统一兜底）。
    return redactDeep(
      saveProposal({
        store: this.o.store,
        chats: this.chats,
        conventions: this.o.conventions,
        redact: this.o.redact,
        id,
        actor: 'web',
        ...(body.confirm === undefined ? {} : { confirm: body.confirm }),
        ...(body.note === undefined ? {} : { note: body.note }),
        now: this.o.now,
      }),
      this.o.redact,
    )
  }

  /** 按一条任务提议建任务并开始运行：和命令行的 eos chat create 同一条路径（要带确认码），操作人记成 web。 */
  async createTask(id: number, body: Record<string, unknown>): Promise<CreateChatTaskResponse> {
    if (typeof body.confirm !== 'string') return { ok: false, error: '需要 confirm（页面上的确认码）' }
    const edits: Partial<TaskInput> = {}
    for (const k of ['repo', 'workflow', 'request'] as const) {
      const v = body[k]
      if (v === undefined) continue
      if (typeof v !== 'string') return { ok: false, error: `${k} 必须是文字` }
      edits[k] = v
    }
    const r = await createFromProposal({
      chats: this.chats,
      create: this.o.createTask,
      dataDir: this.o.dataDir,
      redact: this.o.redact,
      id,
      actor: 'web',
      edits,
      confirm: body.confirm,
      now: this.o.now,
    })
    if (!r.ok) return redactDeep(r, this.o.redact)
    // 和「新建任务」页一样：建好就开始运行。开始不了时任务已经建了，告诉页面原因，任务页上可以续跑。
    const started = this.o.startTask(r.taskId)
    return started.ok ? { ok: true, task: r.taskId } : { ok: true, task: r.taskId, warning: this.o.redact(`任务已创建，但没能开始运行：${started.error}`) }
  }

  /** 放弃一条提议（kind 'proposal'）或任务提议（kind 'task'），操作人记成 web。 */
  drop(kind: 'proposal' | 'task', id: number): DropChatProposalResponse {
    const r =
      kind === 'proposal' ? dropProposal({ chats: this.chats, id, actor: 'web', now: this.o.now }) : dropTaskProposal({ chats: this.chats, dataDir: this.o.dataDir, id, actor: 'web', now: this.o.now })
    return r.ok ? { ok: true } : { ok: false, error: this.o.redact(r.error) }
  }
}
