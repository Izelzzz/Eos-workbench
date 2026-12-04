// 对话 agent：不绑定任务，可以多轮对话。只认 Executor 接口和 AgentProfile，不依赖某一个执行器。
// - 能力面由平台定死：没有执行器自带的任何工具（builtinTools: 'none'），只读平台数据的工具经这次调用的 MCP 端点（mcp.ts）交给它；
//   模板（内置的 assistant，团队可以改）只提供执行器（建对话时定下）、模型、effort 和提示词，改模板放不开权限。
// - 每说一句话是一次调用：开一个新的 MCP 端点（新端口、新令牌），调用结束就关掉，并让执行器释放资源。
// - 对话记录、trace、用量存在自己的表里（store.ts），平台重启后接着聊；执行器那一侧的会话按对话 id 续接。
// - 平台重启时一句话的调用可能没做完：下次说话前先向执行器认领那次调用的回复，认领不到记一条「没有得到回复」。
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Conventions } from '../conventions/conventions.ts'
import { redactDeep } from '../credentials/redact.ts'
import type { AgentNeeds, AgentProfile, Executor, ExecutorCheck, Reply, Routing } from '../executor/types.ts'
import { needsOf } from '../executor/types.ts'
import { acquire } from '../runner/lock.ts'
import type { TraceEvent } from '../trace/types.ts'
import { TOOL_GROUPS } from '../workflow/types.ts'
import { openEndpoint } from './mcp.ts'
import type { ChatStore } from './store.ts'
import { PROPOSE_TOOL, proposer, proposeToolSpec } from './proposals.ts'
import { PROPOSE_TASK_TOOL, proposeTaskToolSpec, taskProposer, usedRepos } from './tasks.ts'
import { workflowProblem } from '../runner/workflow-check.ts'
import { callTool, type DataSource, toolList, TOOLS } from './tools.ts'
import type { ChatActor, ChatCall, ChatDetail, ChatProposal, ChatRead, ChatSummary } from './types.ts'
import { ASSISTANT_TEMPLATE } from './types.ts'

export const ASSISTANT = ASSISTANT_TEMPLATE
/** MCP 服务名：agent 看到的工具名里会带上它（各执行器的写法不同）。 */
export const MCP_NAME = 'eos'
export const MAX_MESSAGE_CHARS = 20_000

export type ChatFailure = 'input' | 'busy' | 'config' | 'upstream'
export type SendResult = { ok: true; chat: ChatSummary; reply: string; call: ChatCall } | { ok: false; cause: ChatFailure; error: string; chat?: ChatSummary }

export type ChatOptions = {
  chats: ChatStore
  data: DataSource
  conventions: Conventions
  executor: Executor
  dataDir: string
  redact: (s: string) => string
  now: () => number
  /** 每个 trace 事件到达时（已遮蔽）：命令行用它显示进度，网页用它边生成边显示。 */
  onEvent?: (chatId: string, e: TraceEvent) => void
  /** 模板写的执行器没有登记时返回原因：建对话时核对，没登记的名字不记进对话。不给时不核对。 */
  /** 建对话时核对模板写的执行器：没登记、或者做不到对话 agent 要的能力面（没有自带工具、接平台的 HTTP MCP）时返回原因。不给时不核对。 */
  checkExecutor?: ExecutorCheck
  /** 平台现在的默认执行器：模板没写 executor 时，建对话时用它并记下来。不给时不记，由注册表按它的默认值定。 */
  routing?: Routing
}

const keyOf = (id: string) => `chat/${id}`

/** 对话 agent 的能力面（mcp 在每次调用时换成这次的端点）：一个自带工具都没有，只用平台经 HTTP MCP 交给它的工具。 */
const CHAT_PROFILE = { builtinTools: 'none', denyTools: [...TOOL_GROUPS], skills: [], background: false } as const satisfies Omit<AgentProfile, 'mcp'>
/** 建对话时核对执行器做不做得到：和 call 里交给执行器的同一份能力面，加上一个 HTTP MCP 端点。 */
const CHAT_NEEDS: AgentNeeds = needsOf({ ...CHAT_PROFILE, denyTools: [...CHAT_PROFILE.denyTools], skills: [], mcp: [{ name: MCP_NAME, url: 'http://127.0.0.1/', headers: {} }] })
const nonceOf = (id: string, seq: number) => `chat/${id}/${seq}`

/** 一次调用是对话里哪一句用户的话引起的（nonceOf 的反过来）。 */
export const turnOf = (call: string): { chat: string; seq: number } | undefined => {
  const m = /^chat\/([^/]+)\/(\d+)$/.exec(call)
  return m === null ? undefined : { chat: m[1]!, seq: Number(m[2]) }
}

/**
 * 一条提议（约定或任务）现在能不能由人处理（保存、创建、重提）：它所在的那一轮已经有了回复，而且没有一轮正在重提它。
 * - 所在那一轮还没有回复：那一轮之后可能被作废；
 * - 对话的最后一条是重提这条约定提议的话、还没有回复：那一轮可能提出代替它的一版。revising 传约定提议的号（任务提议不能重提，不传）。
 * 别的一轮还没有回复时照常可以处理：那一轮不会作废、也不会代替这条提议（同一个约定的新提议按版本核对，保存了一条另一条就过期）。
 */
export const settled = (p: { call: string; chatId: string }, chats: ChatStore, revising?: number): boolean => {
  const turn = turnOf(p.call)
  if (turn === undefined || turn.chat !== p.chatId) return false
  const log = chats.log(p.chatId)
  const last = log.at(-1)
  if (revising !== undefined && last?.role === 'user' && last.revises === revising) return false
  return log.find(m => m.seq > turn.seq)?.role === 'assistant'
}

/** 重提时交给 agent 的话：用户的原话、要重提的是哪条提议，以及那条提议的全文（会话里不一定还留着）。 */
const revisePrompt = (p: ChatProposal, text: string, redact: (s: string) => string): string =>
  `用户要你按下面这句话重新提一版提议 #${p.id}（${p.kind === 'workflow' ? '工作流' : 'Agent 模板'}「${p.name}」）：\n\n${text}\n\n` +
  // 提议记下之后平台才有的凭据值也不交给模型：和工具的返回一样先遮蔽。
  `提议 #${p.id} 的理由：${redact(p.rationale)}\n\n提议 #${p.id} 的完整内容：\n\n\`\`\`yaml\n${redact(p.content)}\n\`\`\`\n\n` +
  `改好后用 ${PROPOSE_TOOL} 提交完整的 YAML，kind 和 name 不变；这一轮做完后，提议 #${p.id} 就由新的一版代替，不能再保存。用户的话不清楚、需要先问清楚时，不要提议，直接在回答里问。`

/**
 * 执行器报告的工具名 → 平台工具的名字；不是平台的只读工具时 undefined。执行器可能给 MCP 工具加前缀（例如 mcp__eos__list_tasks），所以按结尾认。
 * 执行了别的工具，说明执行器没有按 builtinTools: 'none' 去掉自带工具：这一轮作废（失败就关）。
 */
const OURS = [...TOOLS.map(t => t.name), PROPOSE_TOOL, PROPOSE_TASK_TOOL]
export const ours = (name: string): string | undefined => OURS.find(t => name === t || name.endsWith(`__${t}`))

/** 这次调用执行了的工具里，不是平台只读工具的那些（只看真正执行了的 tool_start；模型要了但执行器没有的工具不算）。 */
const foreignIn = (events: TraceEvent[]): string[] => [...new Set(events.flatMap(e => (e.kind === 'tool_start' && ours(e.name) === undefined ? [e.name] : [])))]

/** 记下的工具参数最多 500 字。调用方先遮蔽再截断：截断处的半截凭据遮蔽认不出来。 */
const cutArgs = (args: string): string => args.slice(0, 500)

/** trace 里的工具调用 → agent 读了哪些数据（认领回来的调用没有端点的记录，从 trace 里还原；工具名和端点记的一样，不带前缀）。 */
const readsIn = (events: TraceEvent[]): ChatRead[] => {
  const failed = new Set(events.flatMap(e => (e.kind === 'tool_end' && e.isError ? [e.id] : [])))
  return events.flatMap(e => (e.kind === 'tool_start' ? [{ tool: ours(e.name) ?? e.name, args: cutArgs(e.args), isError: failed.has(e.id) }] : []))
}

/** 归档了的对话不能接着说。 */
const ARCHIVED = '这个对话已经归档：先恢复再接着说'

export class Chats {
  constructor(private readonly o: ChatOptions) {}

  list(): ChatSummary[] {
    return this.o.chats.list()
  }

  detail(id: string): ChatDetail | undefined {
    return this.o.chats.detail(id)
  }

  /** 新建一个对话并发第一句话。 */
  async start(text: string, actor: ChatActor): Promise<SendResult> {
    const bad = this.invalid(text)
    if (bad !== undefined) return { ok: false, cause: 'input', error: bad }
    // 执行器在建对话时定下：会话在那个执行器里，之后改了模板的 executor 或默认执行器也不换（换了就续接不上，也找不回回复）。
    // 模板只写了 model 时，模型名是按能改默认执行器之前的默认执行器写的，用它
    const template = this.o.conventions.lookup()(ASSISTANT)?.template
    const executor = template?.executor ?? (template?.model !== undefined ? this.o.routing?.previousDefault() : this.o.routing?.defaultExecutor())
    const problem = this.o.checkExecutor?.(executor, CHAT_NEEDS)
    if (problem !== undefined) return { ok: false, cause: 'config', error: `Agent 模板「${ASSISTANT}」：${problem}` }
    const id = `c${this.o.now().toString(36)}${randomBytes(4).toString('hex')}`
    this.o.chats.create({ id, firstMessage: this.o.redact(text), actor, ...(executor === undefined ? {} : { executor }) }, this.o.now())
    return this.send(id, text, actor)
  }

  async send(id: string, text: string, actor: ChatActor): Promise<SendResult> {
    return this.turn(id, text, actor)
  }

  /**
   * 用户对一条约定的提议说一句话，请 agent 据此重新提一版。这一轮记下同一个约定的新提议后，旧的那条标成被代替，不能再保存；
   * 这一轮没有提出新的一版（例如 agent 先问清楚）或者失败了，旧的那条照旧待确认。
   */
  async revise(proposalId: number, text: string, actor: ChatActor): Promise<SendResult> {
    const p = this.o.chats.proposal(proposalId)
    if (p === undefined) return { ok: false, cause: 'input', error: `没有提议 #${proposalId}` }
    return this.turn(p.chatId, text, actor, p.id)
  }

  /** 为什么这条提议现在不能重提；能重提时 undefined。 */
  private unrevisable(p: ChatProposal): string | undefined {
    if (p.saved !== undefined) return `提议 #${p.id} 已经保存过，不能重提：要改请直接说`
    if (p.voided !== undefined) return `提议 #${p.id} 已作废，不能重提：${p.voided}`
    if (p.replacedBy !== undefined) return `提议 #${p.id} 已经有新的一版 #${p.replacedBy}，请对新的一版说`
    if (p.dropped !== undefined) return `提议 #${p.id} 已经放弃了，不能重提：要改请直接说`
    if (!settled(p, this.o.chats, p.id)) return `提议 #${p.id} 所在的那一轮还没有回复，或者正在重提它，等这一轮结束再重提`
    return undefined
  }

  private async turn(id: string, text: string, actor: ChatActor, revises?: number): Promise<SendResult> {
    const chat = this.o.chats.summary(id)
    if (chat === undefined) return { ok: false, cause: 'input', error: `没有对话 ${id}` }
    if (chat.archivedAt !== undefined) return { ok: false, cause: 'input', error: ARCHIVED, chat }
    const bad = this.invalid(text)
    if (bad !== undefined) return { ok: false, cause: 'input', error: bad, chat }
    const t = this.o.conventions.lookup()(ASSISTANT)
    if (t === undefined) return { ok: false, cause: 'config', error: `平台上没有可用的 Agent 模板「${ASSISTANT}」`, chat }
    // 同一个对话同一时间只有一次调用（网页和命令行共用这把锁）：执行器的会话不能同时收两句话。
    const lock = acquire(join(this.o.dataDir, 'locks'), `chat-${id}`)
    if ('heldBy' in lock) return { ok: false, cause: 'busy', error: `这个对话正在回复上一句（进程 ${lock.heldBy}），等它结束再发`, chat }
    try {
      const unclaimed = await this.recover(id)
      if (unclaimed !== undefined) return { ok: false, cause: 'upstream', error: unclaimed, chat }
      // 拿到锁、认领过上一句之后再核对：这时没有别的一轮在进行，提议的状态不会在这之后被这个对话改掉。
      const target = revises === undefined ? undefined : this.o.chats.proposal(revises)
      if (revises !== undefined && target === undefined) return { ok: false, cause: 'input', error: `没有提议 #${revises}`, chat }
      const log = this.o.chats.log(id)
      const first = !log.some(m => m.role === 'assistant')
      // 能不能重提在追加这句话的同一个事务里核对：别的进程在这之前保存了它，这里就看得到，不会白调一次模型。
      // 归档了的对话不能接着说：也在这个事务里核对，免得刚被别处归档。
      const appended = this.o.chats.append(id, { at: this.o.now(), role: 'user', text: this.o.redact(text), actor, ...(target === undefined ? {} : { revises: target.id }) }, () =>
        this.o.chats.summary(id)?.archivedAt !== undefined ? ARCHIVED : target === undefined ? undefined : this.unrevisable(this.o.chats.proposal(target.id)!),
      )
      if (typeof appended === 'string') return { ok: false, cause: 'input', error: appended, chat }
      const seq = appended
      // 还没有回复过的对话（第一句，或者之前每一句都失败了）带上角色说明；之后执行器按 key 续接同一个会话，不再重复。
      // 重提的对话一定已经有过回复（提议所在的那一轮有回复），不会是第一句。
      const said = target === undefined ? text : revisePrompt(target, text, this.o.redact)
      const prompt = first ? `${t.template.prompt.trimEnd()}\n\n# 用户说\n\n${said}` : said
      const executor = this.executorOf(id)
      return await this.call(
        id,
        seq,
        prompt,
        {
          ...(executor === undefined ? {} : { executor }),
          ...(t.template.model === undefined ? {} : { model: t.template.model }),
          ...(t.template.effort === undefined ? {} : { effort: t.template.effort }),
        },
        target,
      )
    } finally {
      lock.release()
    }
  }

  private invalid(text: string): string | undefined {
    if (text.trim() === '') return '消息不能为空'
    if (text.length > MAX_MESSAGE_CHARS) return `消息太长（${text.length} 字），最多 ${MAX_MESSAGE_CHARS} 字`
    return undefined
  }

  private async call(id: string, seq: number, prompt: string, route: { executor?: string; model?: string; effort?: 'low' | 'high' | 'max' }, revises?: ChatProposal): Promise<SendResult> {
    const { chats, redact } = this.o
    const nonce = nonceOf(id, seq)
    const cwd = join(this.o.dataDir, 'chat', id)
    mkdirSync(cwd, { recursive: true })
    // 提议工具只写提议表（待确认），不写约定、不建任务；其余工具只读。
    const { store } = this.o.data
    const conventions = this.o.conventions
    const propose = proposer({
      conventions: { current: (kind, name) => store.convention(kind, name), validate: (kind, name, content) => conventions.validate(kind, name, content), lookup: () => conventions.lookup() },
      record: (p, at) => chats.addProposal(p, at),
      redact,
      chatId: id,
      call: nonce,
      now: this.o.now,
      ...(revises === undefined ? {} : { revises }),
    })
    // 任务提议只写任务提议表，不建任务。工作流只认平台上保存过的（不认文件路径），并核对每个角色的执行器做得到。
    const proposeTask = taskProposer({
      check: {
        repos: () => usedRepos(store).map(r => r.repo),
        workflow: name => {
          if (store.convention('workflow', name) === undefined)
            return `平台上没有这个工作流。现有：${
              store
                .conventions('workflow')
                .map(w => w.name)
                .join('、') || '（无）'
            }`
          const resolved = conventions.resolve(name)
          return resolved.ok ? workflowProblem(resolved.workflow, this.o.checkExecutor) : resolved.error
        },
      },
      record: (p, at) => chats.addTaskProposal(p, at),
      redact,
      chatId: id,
      call: nonce,
      now: this.o.now,
    })
    const endpoint = await openEndpoint({
      name: MCP_NAME,
      tools: [...toolList(), proposeToolSpec(), proposeTaskToolSpec()],
      call: (name, args) => (name === PROPOSE_TOOL ? propose(args) : name === PROPOSE_TASK_TOOL ? proposeTask(args) : callTool(this.o.data, redact, name, args)),
    })
    const events: TraceEvent[] = []
    chats.appendTrace(id, nonce, [{ kind: 'call_start', t: this.o.now() }])
    let reply: Reply
    try {
      reply = await this.o.executor.send({
        key: keyOf(id),
        nonce,
        prompt,
        spec: {
          ...route,
          write: 'none',
          cwd,
          profile: { ...CHAT_PROFILE, denyTools: [...CHAT_PROFILE.denyTools], skills: [], mcp: [endpoint.mcp] },
        },
        ask: async q => q.items.map(() => '不能向用户提问：请直接回答，信息不够时在回答里说明还需要什么。'),
        onEvent: raw => {
          const e = redactDeep(raw, redact)
          events.push(e)
          chats.appendTrace(id, nonce, [e])
          this.o.onEvent?.(id, e)
        },
      })
    } catch (e) {
      return this.failed(id, nonce, `调用失败：${redact((e as Error).message)}`)
    } finally {
      await endpoint.close()
      await this.o.executor.release(cwd).catch(() => undefined)
    }
    const foreign = foreignIn(events)
    if (foreign.length > 0) {
      const reason = `agent 调用了平台工具以外的工具（${foreign.join('、')}），这一轮作废`
      return this.failed(id, nonce, reason)
    }
    return this.succeeded(id, nonce, reply, endpoint.reads())
  }

  /**
   * 这一轮有了回复。它是一次重提、而且记下了代替的新提议时，旧的那条标成被代替。
   * 这一轮里同一个约定提了几版时用最后一版，前面几版也标成被它代替：agent 自己改过的草稿不留给人保存。
   */
  private succeeded(id: string, nonce: string, reply: Reply, reads: ChatRead[]): SendResult {
    const versions = this.o.chats.proposals(id).filter(p => p.call === nonce && p.revises !== undefined)
    const last = versions.at(-1)
    if (last !== undefined) for (const p of [{ id: last.revises! }, ...versions.slice(0, -1)]) this.o.chats.markReplaced(p.id, last.id)
    // 工具参数是模型给的原文（可能抄了用户贴进来的 key），存下来之前遮蔽。
    const call: ChatCall = { ...(reply.model === undefined ? {} : { model: reply.model }), usage: reply.usage, ms: reply.ms, reads: reads.map(r => ({ ...r, args: cutArgs(this.o.redact(r.args)) })) }
    const text = this.o.redact(reply.text)
    this.o.chats.append(id, { at: this.o.now(), role: 'assistant', text, call })
    return { ok: true, chat: this.o.chats.summary(id)!, reply: text, call }
  }

  /** 这一轮没有得到回复：记下原因，这一轮的提议跟着作废（用户没看到 agent 对它们的说明，不能拿去保存）。 */
  private failed(id: string, call: string, error: string): SendResult {
    this.o.chats.voidProposals(call, error)
    this.o.chats.append(id, { at: this.o.now(), role: 'error', text: error })
    return { ok: false, cause: 'upstream', error, chat: this.o.chats.summary(id)! }
  }

  /**
   * 最后一条是用户的话、后面没有结果：那次调用没做完（平台重启或进程被杀）。向执行器认领回复，认领不到就记下来。
   * 执行器出错（例如建不起来）时什么都不记、返回原因：不是"没有回复"，修好之后下一句还能认领。
   */
  /** 对话的执行器：建对话时记下的；没有记下的旧对话在能改默认执行器之前的默认执行器里。 */
  private executorOf(id: string): string | undefined {
    return this.o.chats.executorOf(id) ?? this.o.routing?.previousDefault()
  }

  private async recover(id: string): Promise<string | undefined> {
    const last = this.o.chats.log(id).at(-1)
    if (last?.role !== 'user') return
    const nonce = nonceOf(id, last.seq)
    const executor = this.executorOf(id)
    let found: Reply | undefined
    try {
      found = await this.o.executor.findReply(keyOf(id), nonce, executor)
    } catch (e) {
      return `上一句的回复认领不了：${this.o.redact((e as Error).message)}`
    }
    if (found === undefined) {
      const reason = '这一句没有得到回复：调用没有做完（可能是平台重启了），可以再说一次'
      this.o.chats.voidProposals(nonce, reason)
      this.o.chats.append(id, { at: this.o.now(), role: 'error', text: reason })
      return
    }
    const events = redactDeep(await this.o.executor.traceOf(keyOf(id), nonce, executor).catch(() => []), this.o.redact)
    // 运行时已经记下的事件不重复写（进程是在调用中途死的，事件流可能已经记了一部分；只在一条都没有时补上回放的）。
    if (!this.o.chats.trace(id).some(r => r.call === nonce && r.event.kind !== 'call_start')) this.o.chats.appendTrace(id, nonce, events)
    const foreign = foreignIn(events)
    if (foreign.length > 0) {
      const reason = `agent 调用了平台工具以外的工具（${foreign.join('、')}），这一轮作废`
      this.o.chats.voidProposals(nonce, reason)
      this.o.chats.append(id, { at: this.o.now(), role: 'error', text: reason })
      return
    }
    this.succeeded(id, nonce, found, readsIn(events))
  }
}
