import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatListItem, ChatStreamLine, ChatView } from '../api.ts'
import { getChat, listChats, sendChat } from '../api.ts'
import { Alert, Button } from '../ui/index.ts'
import { AllChats } from './AllChats.tsx'
import { ChatHeader } from './ChatHeader.tsx'
import { ChatHome } from './ChatHome.tsx'
import { ChatLog, LiveTurn, type Card, type Live } from './ChatLog.tsx'
import { Composer } from './Composer.tsx'
import { ProposalCard } from './cards/ProposalCard.tsx'
import { TaskCard } from './cards/TaskCard.tsx'

// 画板用到 React Flow，体积大：打开时才加载
// 画板的代码只在打开时下载。下载失败（例如平台升级后旧的文件没了、网断了）时显示原因，不让整个页面空白
const FlowCanvas = lazy(() =>
  import('./FlowCanvas.tsx').catch((e: Error) => ({
    default: ({ onBack }: { onBack: () => void }) => (
      <div className="mx-auto flex w-full max-w-190 flex-col gap-3 px-5 py-9">
        <Alert variant="destructive" role="alert">
          画板没有加载出来：{e.message}。刷新页面后再试。
        </Alert>
        <Button variant="outline" className="self-start" onClick={onBack}>
          回到对话
        </Button>
      </div>
    ),
  })),
)

/** #/chat 是新对话，#/chat/<id> 是一个对话，#/chat/all 是全部对话，#/chat/archived 是已归档的对话 */
export type ChatRoute = { view: 'chat'; id?: string } | { view: 'all'; archived: boolean }
export const parseChatRoute = (hash: string): ChatRoute | undefined => {
  if (hash === '#/chat') return { view: 'chat' }
  if (hash === '#/chat/all') return { view: 'all', archived: false }
  if (hash === '#/chat/archived') return { view: 'all', archived: true }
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
  const [listError, setListError] = useState<string>()
  const [view, setView] = useState<ChatView>()
  // 在画板里看的那条提议（提议号）：画板整页显示，「回到对话」回来
  const [canvas, setCanvas] = useState<number>()
  // 正在进行的一轮属于哪个对话（新对话是 'new'）：换到别的对话时不显示在那里。done：这一轮结束了，等记录读出来就去掉。
  // target：新对话第一轮结束、拿到的对话 id：跳过去、记录还没读出来时照样显示这一轮，不闪回开头
  const [live, setLive] = useState<{ chat: string; target?: string; turn: Live; done: boolean }>()
  const [error, setError] = useState<string>()
  const body = useRef<HTMLDivElement>(null)
  // 现在打开的是哪个对话：请求回来时对一下，不是它的就不显示（等的时候用户可能换了对话）。onNew：还停在新对话的开头（不是全部对话）
  const current = useRef(id)
  current.current = id
  const onNew = useRef(false)
  onNew.current = route.view === 'chat' && id === undefined
  // 离开对话页（页面卸载）之后，还没结束的那一轮回来时不再把人拉回来、也不再改这个页面的状态
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const loadList = useCallback(
    () =>
      listChats().then(
        c => (setChats(c), setListError(undefined)),
        e => setListError(String((e as Error).message)),
      ),
    [],
  )
  const loadView = useCallback(async (chat: string) => {
    try {
      const v = await getChat(chat)
      if (!mounted.current || current.current !== chat) return
      setView(v)
      setError(undefined)
      // 这个对话里刚结束的那一轮：记录读出来了，换成记录里的样子
      setLive(l => (l?.done === true && (l.chat === chat || l.target === chat) ? undefined : l))
    } catch (e) {
      if (mounted.current && current.current === chat) setError(String((e as Error).message))
    }
  }, [])
  useEffect(() => void loadList(), [loadList])
  useEffect(() => {
    // 换了对话：清掉上一个对话的内容、错误和卡片上的状态，再读新的（新对话第一轮结束后跳过来时，已经读出来的不清）
    setView(v => (v?.id === id ? v : undefined))
    setCanvas(undefined)
    setError(undefined)
    if (id !== undefined) void loadView(id)
  }, [id, loadView])

  const liveHere = live !== undefined && (live.chat === (id ?? 'new') || (id !== undefined && live.target === id)) ? live.turn : undefined
  // 有新内容时平滑地滚到底；换对话时直接到底。系统设置了减少动态效果时不做动画
  const shownId = view?.id
  const lastShown = useRef<string>(undefined)
  useEffect(() => {
    const el = body.current
    // 画板开着时对话藏起来了：不滚（回来时回到原来的卡片）
    if (el === null || el.offsetParent === null) return
    const smooth = lastShown.current === shownId && !matchMedia('(prefers-reduced-motion: reduce)').matches
    lastShown.current = shownId
    const behavior = smooth ? 'smooth' : 'auto'
    // 宽屏时记录自己滚；窄屏时滚的是整页
    if (el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight, behavior })
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior })
  }, [shownId, view?.log.length, liveHere])

  /** 发一句话；revises：这句话是请代理人按它重提那条提议（在提议所在的这个对话里进行） */
  const send = async (text: string, revises?: number): Promise<boolean> => {
    setError(undefined)
    const from = id
    const key = from ?? 'new'
    let turn: Live = { text, reads: [], steps: [] }
    setLive({ chat: key, turn, done: false })
    const on = (line: ChatStreamLine) => {
      if (line.type === 'read') turn = { ...turn, reads: [...turn.reads, { id: line.id, tool: line.tool, args: line.args, isError: false }] }
      else if (line.type === 'read_failed') turn = { ...turn, reads: turn.reads.map(r => (r.id === line.id ? { ...r, isError: true } : r)) }
      else if (line.type === 'text') turn = { ...turn, steps: [...turn.steps, line.text] }
      setLive({ chat: key, turn, done: false })
    }
    let r
    try {
      r = await sendChat(revises !== undefined ? { text, revises } : { ...(from === undefined ? {} : { chat: from }), text }, on)
    } catch (e) {
      setLive(undefined)
      if (current.current === from) setError(`没有发出去：${(e as Error).message}`)
      return false
    }
    void loadList()
    const chat = r.chat ?? from
    if (!r.ok && current.current === from) setError(r.error)
    if (chat === undefined) {
      setLive(undefined)
      return r.ok
    }
    // 这一轮留在页面上，直到记录读出来（loadView 去掉它）：说的话和回复不会闪一下不见
    setLive({ chat: key, ...(from === undefined ? { target: chat } : {}), turn, done: true })
    if (!mounted.current) return r.ok
    if (from === undefined && onNew.current) location.hash = `#/chat/${chat}`
    else if (current.current === chat) await loadView(chat)
    else setLive(undefined)
    return r.ok
  }

  // key：在全部对话和已归档之间切换时重新开始（搜索、撤销的提示不带过去）
  if (route.view === 'all') return <AllChats key={String(route.archived)} archived={route.archived} onChanged={() => void loadList()} />
  const onCanvas = canvas === undefined ? undefined : view?.proposals.find(p => p.proposal.id === canvas)
  // 从画板回来：回到那张卡片，焦点放回「在画板里看整个流程」
  const closeCanvas = () => {
    const from = canvas
    setCanvas(undefined)
    requestAnimationFrame(() => {
      const card = document.querySelector(`[data-card-id="proposal-${from}"]`)
      card?.scrollIntoView()
      card?.querySelector<HTMLElement>('[data-canvas]')?.focus({ preventScroll: true })
    })
  }

  const turnBusy = live !== undefined && !live.done
  // 卡片的 key 只带提议号：处理之后、确认码变了之后都是同一张卡片（错误、提示留着，收起有动效，读屏能读到结果）；
  // 确认码变了时勾选由卡片自己清掉
  const cardOf = (c: Card): ReactNode =>
    view === undefined ? null : c.kind === 'proposal' ? (
      <ProposalCard
        key={`p-${c.v.proposal.id}`}
        v={c.v}
        busy={turnBusy}
        onChanged={() => void loadView(view.id)}
        onRevise={text => send(text, c.v.proposal.id)}
        {...(c.v.graph === undefined ? {} : { onCanvas: () => setCanvas(c.v.proposal.id) })}
      />
    ) : (
      <TaskCard key={`t-${c.v.proposal.id}`} v={c.v} repos={view.repos} onChanged={() => void loadView(view.id)} />
    )

  const parts: Record<PartId, () => ReactNode> = {
    header: () => <ChatHeader key="header" title={id === undefined ? undefined : view?.id === id ? view.title : chats?.find(c => c.id === id)?.title} current={id} recent={chats ?? []} />,
    body: () => (
      // relative：记录里绝对定位的东西（卡片上只给读屏的结果）以这里为准、跟着记录滚。不加的话它们按整页定位，
      // 落在一屏以下，把页面撑得比窗口高，整页能滚，输入框就被顶上去
      <div key="body" ref={body} className="relative flex min-h-0 flex-1 flex-col gap-4 px-5 pb-5 md:overflow-y-auto">
        <span className="flex-1" />
        {id === undefined ? (
          liveHere === undefined ? (
            <ChatHome recent={chats ?? []} error={listError} />
          ) : (
            <LiveTurn live={liveHere} />
          )
        ) : view === undefined ? (
          liveHere !== undefined ? (
            <LiveTurn live={liveHere} />
          ) : (
            <p className="m-0 text-ink-3">{error ?? '加载中…'}</p>
          )
        ) : (
          // key 带上对话的 id：换对话时卡片重新开始，不沿用上一个对话里卡片的状态
          <ChatLog key={view.id} view={view} live={liveHere} cardOf={cardOf} />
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
        <Composer busy={turnBusy} onSend={text => send(text)} />
      </div>
    ),
  }
  // 宽屏：一屏高，记录在中间自己滚。窄屏：导航在顶上，整页滚，输入框贴在屏幕底部
  // 画板整页显示；对话还在、只是藏起来：回来时卡片上的状态（勾选、写了一半的话）都在
  return (
    <>
      {onCanvas?.graph !== undefined && (
        <Suspense fallback={<p className="m-0 px-5 py-9 text-ink-3">正在打开画板…</p>}>
          <FlowCanvas key={onCanvas.proposal.id} v={onCanvas} onBack={closeCanvas} />
        </Suspense>
      )}
      <div className="mx-auto flex w-full max-w-190 flex-1 flex-col md:h-screen md:flex-none" style={onCanvas?.graph === undefined ? undefined : { display: 'none' }}>
        {LAYOUT.map(p => parts[p]())}
      </div>
    </>
  )
}
