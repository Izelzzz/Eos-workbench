import { useEffect, useRef, useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { Alert, AlertDescription, Button, ChevronDownIcon, ChevronUpIcon, cn, Menu, MenuContent, MenuItem, MenuTrigger, XIcon } from '../ui/index.ts'
import { currentIndex, KIND_LABEL, keyOf, titleOf } from './deck.ts'
import { GateCard } from './GateCard.tsx'
import { ProposalCard } from './ProposalCard.tsx'
import { QuestionCard } from './QuestionCard.tsx'
import { SectionHead } from './SectionHead.tsx'

const LEAVE_MS = 250
/** 宽屏（lg）的起点，和 tokens.css 的 --breakpoint-lg 一致：从这里起左栏不随页面滚 */
const WIDE = 900
/** 窄屏时以视口顶下方这么多像素处为准，看哪张卡片是当前的 */
const NARROW_ANCHOR = 80

/**
 * 等你处理：一件一张卡片，上下滚动、对齐到顶，没有滚动条，底部渐变（宽屏）。
 * 每张都是实的（不用先点一下才能操作）；标题右边的下拉和上下按钮跳到某一张，下拉写着当前那张是第几件。
 * 宽屏时当前那张有一圈细边（不止一张时）：卡片都放得下、或者跳到最后几张时列不会滚，没有它就看不出跳到了哪张
 * 做完一件，卡片淡出、下一张补上，并马上刷新工作台的数据。
 */
export function Pending({ items, reload }: { items: WorkbenchItem[]; reload: () => void }) {
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [leaving, setLeaving] = useState<Set<string>>(new Set())
  // 做完之后还要人知道的事（例如已回答、但任务没能接着跑）：卡片消失后仍留在区块顶上，直到关掉
  const [notices, setNotices] = useState<string[]>([])
  const [current, setCurrent] = useState(0)
  const notify = (message: string) => setNotices(prev => [...prev, message])
  const track = useRef<HTMLDivElement>(null)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const all = timers.current
    return () => all.forEach(clearTimeout)
  }, [])
  // 刚做完、服务端还没刷新到的卡片先不显示
  const shown = items.filter(i => !gone.has(keyOf(i)))
  useEffect(() => {
    // 服务端已经不再返回的，从「刚做完」里去掉
    setGone(prev => {
      const keys = new Set(items.map(keyOf))
      const next = new Set([...prev].filter(k => keys.has(k)))
      return next.size === prev.size ? prev : next
    })
  }, [items])
  const at = Math.min(current, Math.max(0, shown.length - 1))

  const cards = () => [...(track.current?.querySelectorAll<HTMLElement>(':scope > [data-card]') ?? [])]
  /** 宽屏时卡片列自己滚；窄屏时列不滚，滚的是整页 */
  const ownScroll = () => track.current !== null && track.current.scrollHeight > track.current.clientHeight
  // 点上下按钮或下拉跳到某一张时，滚动结束前不按位置改当前那张（最后几张滚不到顶，按位置会算成别的）
  const jumping = useRef(false)
  const go = (i: number) => {
    setCurrent(i)
    const t = track.current
    const card = cards()[i]
    if (t === null || card === undefined) return
    // 宽屏时左栏不随页面滚：卡片列放得下、不用滚时，只换当前那张，不滚页面
    const wide = matchMedia(`(min-width: ${WIDE}px)`).matches
    if (wide && !ownScroll()) return
    const target: HTMLElement | Window = wide ? t : window
    const top = wide ? Math.min(card.offsetTop - t.offsetTop, t.scrollHeight - t.clientHeight) : card.getBoundingClientRect().top + window.scrollY - 16
    const from = wide ? t.scrollTop : window.scrollY
    // 已经在那个位置（例如最后几张滚不到顶）：不会有滚动，也就不会有 scrollend，不用等
    if (Math.abs(top - from) < 1) return
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches
    if (smooth) {
      jumping.current = true
      const end = () => {
        jumping.current = false
        clearTimeout(fallback)
        target.removeEventListener('scrollend', end)
      }
      const fallback = setTimeout(end, 2000)
      target.addEventListener('scrollend', end)
    }
    target.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
  }
  const follow = () => {
    const t = track.current
    if (t === null || jumping.current) return
    const list = cards()
    if (ownScroll())
      setCurrent(
        currentIndex(
          list.map(c => c.offsetTop - t.offsetTop),
          t.scrollTop,
        ),
      )
    // 窄屏：看哪张的顶离视口顶部（下来一点）最近
    else
      setCurrent(
        currentIndex(
          list.map(c => c.getBoundingClientRect().top),
          NARROW_ANCHOR,
        ),
      )
  }
  useEffect(() => {
    // 窄屏时卡片随整页滚动，当前那张也要跟着变
    const onWindow = () => !ownScroll() && follow()
    addEventListener('scroll', onWindow, { passive: true })
    return () => removeEventListener('scroll', onWindow)
  })
  const done = (key: string, notice?: string) => {
    if (notice !== undefined) setNotices(prev => [...prev, notice])
    // 焦点在这张卡片里（刚点了「回答」），或者已经掉到了页面上（提交时按钮变成不能点，浏览器把焦点移走了）：
    // 卡片消失时把焦点交给补上来的那张，没有就交给区块标题
    const el = track.current?.querySelector<HTMLElement>(`[data-card="${key}"]`)
    const focused = el?.contains(document.activeElement) === true || document.activeElement === document.body
    setLeaving(prev => new Set([...prev, key]))
    const timer = setTimeout(
      () => {
        timers.current.delete(timer)
        setGone(prev => new Set([...prev, key]))
        setLeaving(prev => new Set([...prev].filter(k => k !== key)))
        if (focused) {
          const sibling = (e: Element | null | undefined, dir: 'next' | 'prev') => {
            for (let c = e; c; c = dir === 'next' ? c.nextElementSibling : c.previousElementSibling) if (c !== el && !(c as HTMLElement).dataset.leaving) return c
            return null
          }
          const card = sibling(el?.nextElementSibling, 'next') ?? sibling(el?.previousElementSibling, 'prev')
          ;(card?.querySelector<HTMLElement>('h3') ?? document.getElementById('wb-pending'))?.focus()
        }
        reload()
      },
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS,
    )
    timers.current.add(timer)
  }

  const nav =
    shown.length > 1 ? (
      <div className="flex min-w-0 items-center gap-1">
        <Menu>
          {/* 标题可能是一整段理由：下拉跟着左栏收窄、一行省略（按钮默认不收缩） */}
          <MenuTrigger render={<Button variant="ghost" size="sm" className="min-w-0 shrink" />}>
            <span className="tabular-nums">
              {at + 1} / {shown.length}
            </span>
            <span className="truncate max-sm:hidden" title={titleOf(shown[at]!)}>
              {titleOf(shown[at]!)}
            </span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuContent>
            {shown.map((i, n) => (
              <MenuItem key={keyOf(i)} lead={String(n + 1)} trail={KIND_LABEL[i.kind]} current={n === at} onClick={() => go(n)}>
                <span className="inline-block w-full truncate align-bottom" title={titleOf(i)}>
                  {titleOf(i)}
                </span>
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
        <Button variant="ghost" size="icon" aria-label="上一件" disabled={at === 0} onClick={() => go(at - 1)}>
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon" aria-label="下一件" disabled={at === shown.length - 1} onClick={() => go(at + 1)}>
          <ChevronDownIcon />
        </Button>
      </div>
    ) : undefined

  return (
    <section aria-labelledby="wb-pending" className="flex min-h-0 flex-col lg:flex-1">
      <SectionHead id="wb-pending" title="等你处理" count={shown.length} dot={shown.length > 0} action={nav} />
      {notices.map((n, k) => (
        <Alert key={k} variant="warning" role="alert" className="mb-4">
          <AlertDescription className="flex items-start justify-between gap-3">
            <span className="wrap-anywhere">{n}</span>
            <Button variant="ghost" size="icon-sm" aria-label="关掉这条提示" onClick={() => setNotices(prev => prev.filter((_, j) => j !== k))}>
              <XIcon />
            </Button>
          </AlertDescription>
        </Alert>
      ))}
      {shown.length === 0 ? (
        <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">现在没有等你处理的事。</p>
      ) : (
        <div className="relative min-h-0 lg:-mx-10 lg:flex-1">
          <div
            ref={track}
            onScroll={follow}
            className="relative flex flex-col gap-5 pt-1.5 pb-8 lg:h-full lg:snap-y lg:snap-mandatory lg:overflow-y-auto lg:scroll-pt-1.5 lg:px-10 lg:pb-30 scrollbar-hidden"
          >
            {shown.map((i, n) => {
              const key = keyOf(i)
              return (
                <div
                  key={key}
                  data-card={key}
                  data-leaving={leaving.has(key) || undefined}
                  className={cn(
                    'flex-none snap-start rounded-card transition duration-250 motion-reduce:transition-none',
                    n === at && shown.length > 1 && 'lg:outline lg:outline-ink-3',
                    leaving.has(key) && 'pointer-events-none -translate-y-7 scale-98 opacity-0',
                  )}
                  onFocusCapture={() => n !== at && setCurrent(n)}
                >
                  {i.kind === 'question' ? (
                    <QuestionCard item={i} onDone={notice => done(key, notice)} />
                  ) : i.kind === 'gate' ? (
                    <GateCard item={i} onDone={notice => done(key, notice)} reload={reload} notify={notify} />
                  ) : (
                    <ProposalCard item={i} onDone={() => done(key)} reload={reload} notify={notify} />
                  )}
                </div>
              )
            })}
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-30 bg-linear-to-t from-bg from-15% to-transparent max-lg:hidden" />
        </div>
      )}
    </section>
  )
}
