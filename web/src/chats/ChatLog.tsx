import { useRef, type ReactNode } from 'react'
import type { ChatMessage, ChatView } from '../api.ts'
import { placeCards, readLabel } from './reads.ts'

type Read = { tool: string; args: string; isError: boolean }

/** 正在进行的这一轮：用户刚说的话，和 agent 到现在为止读了什么、写了什么 */
export type Live = { text: string; reads: (Read & { id: string })[]; steps: string[] }

/** agent 这一轮读了哪些数据、提了什么：一行一条小字，在回复上面 */
function Reads({ reads }: { reads: Read[] }) {
  if (reads.length === 0) return null
  return (
    <ul aria-label="读了哪些数据" className="m-0 flex list-none flex-col gap-0.5 p-0 text-sm text-ink-3">
      {reads.map((r, i) => (
        <li key={i} className={r.isError ? 'text-destructive' : undefined}>
          {readLabel(r)}
        </li>
      ))}
    </ul>
  )
}

const enter = 'animate-enter motion-reduce:animate-none'

// data-msg：消息的种类（user / assistant / error），浏览器核对按它找消息
/** animate：新出现的才淡入（正在进行的这一轮）；打开对话时已有的记录、这一轮结束后换成的记录不再动 */
function UserMessage({ text, animate = false }: { text: string; animate?: boolean }) {
  return (
    <p data-msg="user" className={`m-0 max-w-5/6 self-end rounded-input rounded-br-sm bg-fill px-3.5 py-2 whitespace-pre-wrap wrap-anywhere ${animate ? enter : ''}`}>
      {text}
    </p>
  )
}

function AgentMessage({ reads, text, animate = false }: { reads: Read[]; text: ReactNode; animate?: boolean }) {
  return (
    <div data-msg="assistant" className={`flex min-w-0 flex-col gap-1.5 ${animate ? enter : ''}`}>
      <Reads reads={reads} />
      {text}
    </div>
  )
}

function Message({ m }: { m: ChatMessage }) {
  if (m.role === 'user') return <UserMessage text={m.text} />
  if (m.role === 'error')
    return (
      <p data-msg="error" role="alert" className="m-0 text-sm text-destructive wrap-anywhere">
        没有回复：{m.text}
      </p>
    )
  return <AgentMessage reads={m.call.reads} text={<p className="m-0 whitespace-pre-wrap wrap-anywhere">{m.text}</p>} />
}

/**
 * 一个对话的记录：用户的话在右边，agent 的回复在左边（上面一行行小字是它读了什么）。
 * 提议的卡片放在提出它的那一轮回复后面（cardOf 画卡片）。live 是正在进行的那一轮
 */
export function ChatLog({ view, live, cardOf }: { view: ChatView; live: Live | undefined; cardOf: (c: Card) => ReactNode }) {
  const all: Card[] = [...view.proposals.map(v => ({ kind: 'proposal' as const, at: v.proposal.at, v })), ...view.taskProposals.map(v => ({ kind: 'task' as const, at: v.proposal.at, v }))]
  const cards = placeCards(view.log, all)
  // 打开这个对话时已经有的卡片不动；之后（这一轮结束后）新出现的卡片淡入。换对话时 ChatLog 重新挂载，重新记
  const seen = useRef<Set<string>>(undefined)
  seen.current ??= new Set(all.map(cardKey))
  const card = (c: Card) => (
    <div key={cardKey(c)} className={seen.current!.has(cardKey(c)) ? undefined : enter}>
      {cardOf(c)}
    </div>
  )
  return (
    <>
      {view.log.map(m => (
        <div key={m.seq} className="flex flex-col gap-4">
          <Message m={m} />
          {cards.get(m.seq)?.map(card)}
        </div>
      ))}
      {cards.get(-1)?.map(card)}
      {live !== undefined && <LiveTurn live={live} />}
    </>
  )
}

const cardKey = (c: Card) => `${c.kind}-${c.v.proposal.id}`

export type Card = { kind: 'proposal'; at: number; v: ChatView['proposals'][number] } | { kind: 'task'; at: number; v: ChatView['taskProposals'][number] }

/** 正在进行的一轮：用户刚说的话，agent 读了什么、每一步写了什么；还没写出回复时是「正在回复…」 */
export function LiveTurn({ live }: { live: Live }) {
  return (
    <>
      <UserMessage text={live.text} animate />
      <div aria-live="polite" data-live="">
        <AgentMessage
          animate
          reads={live.reads}
          text={
            live.steps.length === 0 ? (
              <p className="m-0 text-ink-3">正在回复…</p>
            ) : (
              live.steps.map((s, i) => (
                <p key={i} className="m-0 whitespace-pre-wrap wrap-anywhere">
                  {s}
                </p>
              ))
            )
          }
        />
      </div>
    </>
  )
}
