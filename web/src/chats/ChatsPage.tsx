import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatListItem, ChatStreamLine, ChatView } from '../api.ts'
import { getChat, listChats, sendChat } from '../api.ts'
import { Proposal } from '../Chat.tsx'
import { AllChats } from './AllChats.tsx'
import { ChatHeader } from './ChatHeader.tsx'
import { ChatHome } from './ChatHome.tsx'
import { ChatLog, LiveTurn, type Card, type Live } from './ChatLog.tsx'
import { Composer } from './Composer.tsx'

/** #/chat 是新对话，#/chat/<id> 是一个对话，#/chat/all 是全部对话 */
export type ChatRoute = { view: 'chat'; id?: string } | { view: 'all' }
export const parseChatRoute = (hash: string): ChatRoute | undefined => {
  if (hash === '#/chat') return { view: 'chat' }
  if (hash === '#/chat/all') return { view: 'all' }
  const m = /^#\/chat\/(c[0-9a-z]+)$/.exec(hash)
  return m === null ? undefined : { view: 'chat', id: m[1]! }
}

/** 一个对话里有哪几块、什么顺序，只在这里定。每一块是独立的组件，互相不引用 */
type PartId = 'header' | 'body' | 'composer'
const LAYOUT: PartId[] = ['header', 'body', 'composer']

/**
 * 对话页：一个对话居中。顶栏的名字换对话，输入框固定在底部，发送前后位置不变；新对话的开头是「要做什么？」和最近的对话。
 * 发出去的这一轮一边进行一边显示（读了什么、每一步写了什么），结束后换成记录里的样子
 */
export function ChatsPage({ route }: { route: ChatRoute }) {
  const id = route.view === 'chat' ? route.id : undefined
  const [chats, setChats] = useState<ChatListItem[]>()
  const [view, setView] = useState<ChatView>()
  const [live, setLive] = useState<Live>()
  const [error, setError] = useState<string>()
  const [saveErrors, setSaveErrors] = useState<Record<number, string | undefined>>({})
  const body = useRef<HTMLDivElement>(null)

  const loadList = useCallback(() => listChats().then(setChats, e => setError(String((e as Error).message))), [])
  const loadView = useCallback(async (chat: string) => {
    try {
      const v = await getChat(chat)
      setView(v)
      setError(undefined)
    } catch (e) {
      setError(String((e as Error).message))
    }
  }, [])
  useEffect(() => void loadList(), [loadList])
  useEffect(() => {
    // 换了对话：先清掉上一个对话的内容和卡片上的状态，再读新的
    setView(undefined)
    setSaveErrors({})
    if (id !== undefined) void loadView(id)
  }, [id, loadView])

  // 有新内容时平滑地滚到底；换对话时直接到底。系统设置了减少动态效果时不做动画
  const shownId = view?.id
  const lastShown = useRef<string>(undefined)
  useEffect(() => {
    const el = body.current
    if (el === null) return
    const smooth = lastShown.current === shownId && !matchMedia('(prefers-reduced-motion: reduce)').matches
    lastShown.current = shownId
    const behavior = smooth ? 'smooth' : 'auto'
    // 宽屏时记录自己滚；窄屏时滚的是整页
    if (el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight, behavior })
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior })
  }, [shownId, view?.log.length, live])

  const send = async (text: string): Promise<boolean> => {
    setError(undefined)
    let turn: Live = { text, reads: [], steps: [] }
    setLive(turn)
    const on = (line: ChatStreamLine) => {
      if (line.type === 'read') turn = { ...turn, reads: [...turn.reads, { id: line.id, tool: line.tool, args: line.args, isError: false }] }
      else if (line.type === 'read_failed') turn = { ...turn, reads: turn.reads.map(r => (r.id === line.id ? { ...r, isError: true } : r)) }
      else if (line.type === 'text') turn = { ...turn, steps: [...turn.steps, line.text] }
      setLive(turn)
    }
    let r
    try {
      r = await sendChat({ ...(id === undefined ? {} : { chat: id }), text }, on)
    } catch (e) {
      setLive(undefined)
      setError(`没有发出去：${(e as Error).message}`)
      return false
    }
    if (!r.ok) setError(r.error)
    const chat = r.chat ?? id
    // 正在进行的那一轮在重新读出记录之后再去掉，免得说的话和回复闪一下不见
    if (chat !== undefined) await loadView(chat)
    setLive(undefined)
    void loadList()
    if (chat !== undefined && chat !== id) location.hash = `#/chat/${chat}`
    return r.ok
  }

  if (route.view === 'all') return <AllChats chats={chats} />

  const cardOf = (c: Card): ReactNode =>
    c.kind === 'proposal' ? (
      // 确认码变了（权限清单变了）就是另一份要确认的东西：换 key，勾选状态清掉，要重新勾
      <Proposal
        key={`p-${view?.id}-${c.v.proposal.id}-${c.v.code ?? ''}`}
        v={c.v}
        {...(saveErrors[c.v.proposal.id] === undefined ? {} : { error: saveErrors[c.v.proposal.id] })}
        onSaved={err => {
          setSaveErrors(e => ({ ...e, [c.v.proposal.id]: err }))
          if (id !== undefined) void loadView(id)
        }}
      />
    ) : null

  const parts: Record<PartId, () => ReactNode> = {
    header: () => <ChatHeader key="header" title={id === undefined ? undefined : view?.title} current={id} recent={chats ?? []} />,
    body: () => (
      <div key="body" ref={body} className="flex min-h-0 flex-1 flex-col gap-4 px-5 pb-5 md:overflow-y-auto">
        <span className="flex-1" />
        {id === undefined ? (
          live === undefined ? (
            <ChatHome recent={chats ?? []} />
          ) : (
            <LiveTurn live={live} />
          )
        ) : view === undefined ? (
          <p className="m-0 text-ink-3">{error ?? '加载中…'}</p>
        ) : (
          // key 带上对话的 id：换对话时卡片重新开始，不沿用上一个对话里卡片的状态
          <ChatLog key={view.id} view={view} live={live} cardOf={cardOf} />
        )}
        {error !== undefined && (id === undefined || view !== undefined) && (
          <p role="alert" className="m-0 text-sm text-destructive wrap-anywhere">
            {error}
          </p>
        )}
      </div>
    ),
    composer: () => (
      <div key="composer" className="sticky bottom-0 flex-none bg-bg pt-1">
        <Composer busy={live !== undefined} onSend={send} />
      </div>
    ),
  }
  // 宽屏：一屏高，记录在中间自己滚。窄屏：导航在顶上，整页滚，输入框贴在屏幕底部
  return <div className="mx-auto flex w-full max-w-190 flex-1 flex-col md:h-screen md:flex-none">{LAYOUT.map(p => parts[p]())}</div>
}
