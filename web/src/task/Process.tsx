import type { Span } from '../api.ts'
import { Button, ChevronRightIcon, cn, XIcon } from '../ui/index.ts'
import { span as spanText } from './model.ts'
import { roundsOf, type Row, type Step, type StepKind } from './process.ts'

const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `${n}`)

// 每一类步骤在瀑布图上的颜色：只用墨色的深浅；等你回答的那段时间用强调色（强调色全站只表示「等你处理」）
const BAR: Record<StepKind, string> = { 模型: 'bg-ink', 工具: 'bg-ink-3', 检查: 'bg-ink-2', 提问: 'bg-accent', 回答: 'bg-accent' }

/** 瀑布图上的一条：按开始时间和用时，画在这一轮共用的时间轴上。不到 1280 宽时不画（右栏占了位置，放不下），只留右边的用时 */
function Bar({ start, end, from, total, className }: { start: number; end: number; from: number; total: number; className: string }) {
  // 按轴的比例算，再夹在轴里面：时间有问题时也不会画到这一行外面
  const left = Math.min(Math.max((start - from) / total, 0), 1)
  const width = Math.min(Math.max((end - start) / total, 0), 1 - left)
  return (
    <span aria-hidden="true" className="relative hidden h-4 min-w-0 flex-1 xl:flex">
      <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <span className={cn('absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full', className)} style={{ left: `${left * 100}%`, width: `max(3px, ${width * 100}%)` }} />
    </span>
  )
}

/** 由谁运行：执行器和模型，知道几个写几个 */
const runner = (s: Span) => [s.executor, s.model].filter(x => x !== undefined).join(' · ')

type Props = {
  node: Span | undefined
  root: Span
  now: number
  open: Set<string>
  onToggle: (call: string) => void
  picked: string | undefined
  onPick: (step: string, call: string) => void
}

const EMPTY: Partial<Record<Span['status'], string>> = { waiting: '在等你处理，还没有过程。', running: '刚开始，还没有过程。' }

/**
 * 一个阶段的过程，瀑布图：每一轮一条时间轴，从这一轮开始到结束。
 * 一行是一次调用或一次检查，横条的位置是它什么时候开始、长度是用了多久；展开看它里面的每一步，画在同一条时间轴上。
 * 点一步，右栏换成这一步的输入、思考、输出
 */
export function Process({ node, root, now, open, onToggle, picked, onPick }: Props) {
  const rounds = node === undefined ? [] : roundsOf(node, root, now)
  if (rounds.length === 0) return <p className="m-0 rounded-card border border-dashed border-line px-5 py-9 text-center text-ink-3">{EMPTY[node?.status ?? 'pending'] ?? '这个阶段还没有开始。'}</p>
  return (
    <div className="flex flex-col gap-7">
      <h2 className="sr-only">过程</h2>
      {rounds.map(r => {
        const total = r.end - r.start
        return (
          <section key={r.n} aria-label={`第 ${r.n} 轮`} className="flex min-w-0 flex-col">
            <header className="mb-1 flex items-baseline gap-3">
              <h3 className="m-0 flex flex-none items-baseline gap-2 text-sm font-medium text-ink-2 max-xl:flex-1 xl:w-64">
                第 {r.n} 轮<span className={cn('font-normal text-ink-3', r.result === '等你回答' && 'text-accent', r.result === '没通过' && 'text-destructive')}>{r.result}</span>
              </h3>
              <span aria-hidden="true" className="hidden min-w-0 flex-1 justify-between text-xs text-ink-3 tabular-nums xl:flex">
                <span>0</span>
                {/* 很短的一轮（不到 2 秒）中间和结尾取整后一样：只写结尾 */}
                <span>{spanText(total / 2) === spanText(total) ? '' : spanText(total / 2)}</span>
                <span>{spanText(total)}</span>
              </span>
              <span className="hidden w-36 flex-none xl:flex" />
            </header>
            <ul className="m-0 flex list-none flex-col p-0">
              {r.rows.map(row => (
                <CallRow key={row.span.id} row={row} from={r.start} total={total} open={open.has(row.span.id)} onToggle={() => onToggle(row.span.id)} picked={picked} onPick={onPick} />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function CallRow({
  row,
  from,
  total,
  open,
  onToggle,
  picked,
  onPick,
}: {
  row: Row
  from: number
  total: number
  open: boolean
  onToggle: () => void
  picked: string | undefined
  onPick: (step: string, call: string) => void
}) {
  if (row.instant === true) return <InstantRow row={row} from={from} total={total} picked={picked === row.span.id} onPick={() => onPick(row.span.id, row.span.id)} />
  const by = runner(row.span)
  return (
    <li data-call={row.span.id} data-row-kind={row.span.kind} className="border-t border-line last:border-b">
      <Button
        variant="ghost"
        aria-expanded={open}
        onClick={onToggle}
        className="h-auto w-full items-center justify-start gap-3 rounded-control px-0 py-2.5 text-left font-normal hover:bg-transparent aria-expanded:bg-transparent"
      >
        <span className="flex min-w-0 flex-none items-center gap-2 max-xl:flex-1 xl:w-64">
          <ChevronRightIcon width={14} height={14} aria-hidden="true" className={cn('flex-none text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} />
          <span className="w-18 flex-none truncate text-ink-3">{row.who}</span>
          {row.failed && <XIcon width={13} height={13} aria-label="没通过" className="flex-none text-destructive" />}
          <span className="min-w-0 truncate text-ink">{row.what}</span>
        </span>
        <Bar start={row.start} end={row.end} from={from} total={total} className={row.failed ? 'bg-destructive' : row.span.status === 'waiting' ? 'bg-accent' : 'bg-ink'} />
        <span className="flex-none text-right whitespace-nowrap xl:w-36 text-sm text-ink-3 tabular-nums">
          {spanText(row.end - row.start)}
          {row.tokens !== undefined && ` · ${fmtTokens(row.tokens)}`}
        </span>
      </Button>
      {open && (
        <ul className="m-0 mb-2 flex list-none flex-col p-0">
          {by !== '' && <li className="pb-1 pl-6 text-xs text-ink-3">由 {by} 运行</li>}
          {row.steps.length === 0 && <li className="pb-1 pl-6 text-xs text-ink-3">这次没有记下步骤。</li>}
          {row.steps.map(st => (
            <StepRow key={st.span.id} step={st} from={from} total={total} picked={picked === st.span.id} onPick={() => onPick(st.span.id, row.span.id)} />
          ))}
        </ul>
      )}
    </li>
  )
}

function StepRow({ step, from, total, picked, onPick }: { step: Step; from: number; total: number; picked: boolean; onPick: () => void }) {
  const ms = step.end - step.start
  return (
    <li data-step={step.span.id} data-step-kind={step.span.kind}>
      <Button variant="ghost" aria-pressed={picked} onClick={onPick} className={cn('h-8 w-full justify-start gap-3 rounded-lg px-0 text-left text-sm font-normal', picked && 'bg-fill text-ink')}>
        <span className="flex min-w-0 flex-none items-center gap-2 pl-6 max-xl:flex-1 xl:w-64">
          <span className={cn('w-9 flex-none text-ink-3', step.kind === '提问' && 'text-accent')}>{step.kind}</span>
          <span className={cn('min-w-0 truncate text-ink', step.span.status === 'error' && 'text-destructive')}>{step.title}</span>
        </span>
        <Bar start={step.start} end={step.end} from={from} total={total} className={step.span.status === 'error' ? 'bg-destructive' : BAR[step.kind]} />
        <span className="flex-none text-right whitespace-nowrap xl:w-36 text-ink-3 tabular-nums">{ms <= 0 ? '' : step.wait !== undefined ? `等了 ${spanText(ms)}` : spanText(ms)}</span>
      </Button>
    </li>
  )
}

/** 阶段上记下的一件事（验收结论、修正、说明、流程里的提问和回答）：一行，没有步骤，点它右栏看详情。流程里的提问画出等你回答的那段时间 */
function InstantRow({ row, from, total, picked, onPick }: { row: Row; from: number; total: number; picked: boolean; onPick: () => void }) {
  const ms = row.end - row.start
  return (
    <li data-call={row.span.id} data-row-kind={row.span.kind} className="border-t border-line last:border-b">
      <Button
        variant="ghost"
        aria-pressed={picked}
        onClick={onPick}
        className={cn('h-auto w-full justify-start gap-3 rounded-control px-0 py-2.5 text-left font-normal', picked && 'bg-fill text-ink')}
      >
        <span className="flex min-w-0 flex-none items-center gap-2 pl-5.5 max-xl:flex-1 xl:w-64">
          <span className={cn('w-18 flex-none truncate text-ink-3', row.span.kind === 'question' && 'text-accent')}>{row.who}</span>
          <span className="min-w-0 truncate text-ink">{row.what}</span>
        </span>
        <Bar start={row.start} end={row.end} from={from} total={total} className={row.wait !== undefined ? 'bg-accent' : 'bg-ink-3'} />
        <span className="flex-none text-right whitespace-nowrap xl:w-36 text-sm text-ink-3 tabular-nums">{row.wait !== undefined && ms > 0 ? `等了 ${spanText(ms)}` : ''}</span>
      </Button>
    </li>
  )
}
