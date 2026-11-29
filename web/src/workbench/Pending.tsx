import { useEffect, useRef, useState } from 'react'
import type { WorkbenchItem } from '../api.ts'
import { Button, ChevronDownIcon, ChevronUpIcon, cn, Menu, MenuContent, MenuItem, MenuTrigger } from '../ui/index.ts'
import { currentIndex, KIND_LABEL, keyOf, titleOf } from './deck.ts'
import { LinkCard } from './LinkCard.tsx'
import { QuestionCard } from './QuestionCard.tsx'
import { SectionHead } from './SectionHead.tsx'

const LEAVE_MS = 250

/**
 * 等你处理：一件一张卡片，上下滚动、对齐到顶，没有滚动条，底部渐变（宽屏）。
 * 当前那张（顶上的）是实的，其余淡一些；标题右边的下拉和上下按钮跳到某一张。
 * 做完一件，卡片淡出、下一张补上，并马上刷新工作台的数据。
 */
export function Pending({ items, reload }: { items: WorkbenchItem[]; reload: () => void }) {
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [leaving, setLeaving] = useState<string>()
  const [current, setCurrent] = useState(0)
  const track = useRef<HTMLDivElement>(null)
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
  const go = (i: number) => {
    setCurrent(i)
    clearTimeout(jumping.current)
    jumping.current = setTimeout(() => (jumping.current = undefined), 800)
    const t = track.current
    const card = cards()[i]
    // 滚到这张卡片的顶（宽屏时卡片列自己滚；窄屏时列不滚，滚整页）
    if (t !== null && card !== undefined) {
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      if (t.scrollHeight > t.clientHeight) t.scrollTo({ top: card.offsetTop - t.offsetTop, behavior })
      else window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - 16, behavior })
    }
  }
  // 点上下按钮或下拉跳到某一张时，滚动过程中不按位置改当前那张（最后几张滚不到顶，按位置会算成别的）
  const jumping = useRef<ReturnType<typeof setTimeout>>(undefined)
  const onScroll = () => {
    const t = track.current
    if (t === null || jumping.current !== undefined) return
    setCurrent(
      currentIndex(
        cards().map(c => c.offsetTop - t.offsetTop),
        t.scrollTop,
      ),
    )
  }
  const done = (key: string) => {
    setLeaving(key)
    setTimeout(
      () => {
        setGone(prev => new Set([...prev, key]))
        setLeaving(undefined)
        reload()
      },
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE_MS,
    )
  }

  const nav =
    shown.length > 1 ? (
      <div className="flex min-w-0 items-center gap-1">
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="sm" className="min-w-0" />}>
            <span className="tabular-nums">
              {at + 1} / {shown.length}
            </span>
            <span className="truncate max-sm:hidden">{titleOf(shown[at]!)}</span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuContent>
            {shown.map((i, n) => (
              <MenuItem key={keyOf(i)} lead={String(n + 1)} trail={KIND_LABEL[i.kind]} current={n === at} onClick={() => go(n)}>
                {titleOf(i)}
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
      {shown.length === 0 ? (
        <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">现在没有等你处理的事。</p>
      ) : (
        <div className="relative min-h-0 lg:-mx-10 lg:flex-1">
          <div ref={track} onScroll={onScroll} className="flex flex-col gap-5 pt-1.5 pb-8 lg:h-full lg:snap-y lg:snap-mandatory lg:overflow-y-auto lg:scroll-pt-1.5 lg:px-10 lg:pb-30 scrollbar-hidden">
            {shown.map((i, n) => {
              const key = keyOf(i)
              return (
                <div
                  key={key}
                  data-card
                  className={cn(
                    'flex-none snap-start transition duration-250 motion-reduce:transition-none',
                    n !== at && 'lg:opacity-50',
                    leaving === key && 'pointer-events-none -translate-y-7 scale-98 opacity-0',
                  )}
                  onFocusCapture={() => n !== at && setCurrent(n)}
                >
                  {i.kind === 'question' ? <QuestionCard item={i} onDone={() => done(key)} /> : <LinkCard item={i} />}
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
