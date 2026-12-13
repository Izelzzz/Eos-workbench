// 「过程」瀑布图的纯逻辑：一个阶段分成几轮，每一轮一条时间轴；一行是一次调用或一次检查，展开是它里面的每一步。
// 页面和测试共用（tests/web-task-process.test.ts）
import type { Span } from '../api.ts'

/** 一步：模型的一次请求、它调的工具、一项检查、一次提问或回答。wait 是从提问到回答（还没回答时到现在）等你的那段时间 */
export type Step = { span: Span; kind: StepKind; title: string; start: number; end: number; wait?: { start: number; end: number } }
export type StepKind = '模型' | '工具' | '检查' | '提问' | '回答'

/** 一行：一次 agent 调用或一次平台检查 */
export type Row = {
  span: Span
  /** 谁：调用的角色，检查写「检查」 */
  who: string
  /** 做了什么：回复的第一行，没有回复时是这次调用的用途 */
  what: string
  start: number
  end: number
  failed: boolean
  /** 输入加输出的 token；检查没有 */
  tokens?: number
  steps: Step[]
}

export type RoundResult = '进行中' | '等你回答' | '没通过' | '完成'
export type Round = { n: number; result: RoundResult; start: number; end: number; rows: Row[] }

const isRow = (s: Span) => s.kind === 'call' || s.kind === 'check'
const endOf = (s: Span, now: number) => s.end ?? Math.max(now, s.start)
/** 第一行有字的内容，去掉 Markdown 的标题、列表、引用记号和加粗：一行里只看个大概 */
const firstLine = (text: string | undefined) =>
  (text ?? '')
    .split('\n')
    .map(l =>
      l
        .replace(/^\s*(#{1,6}\s+|[-*+>]\s+)/, '')
        .replaceAll('**', '')
        .trim(),
    )
    .find(l => l !== '') ?? ''

/** 一次调用或检查里面的每一步，按开始时间。工具排在请求它的那一步后面；提问带上等你回答的那段时间 */
export const stepsOf = (row: Span, now: number): Step[] => {
  const out: Step[] = []
  const answers = row.children.filter(c => c.kind === 'answer')
  for (const c of row.children) {
    if (c.kind === 'model') {
      out.push({ span: c, kind: '模型', title: c.meta['请求工具'] === undefined ? c.name : `${c.name} · 调用 ${c.meta['请求工具']}`, start: c.start, end: endOf(c, now) })
      for (const t of c.children) out.push({ span: t, kind: '工具', title: t.name, start: t.start, end: endOf(t, now) })
    } else if (c.kind === 'tool') out.push({ span: c, kind: '工具', title: c.name, start: c.start, end: endOf(c, now) })
    else if (c.kind === 'check') out.push({ span: c, kind: '检查', title: c.name, start: c.start, end: endOf(c, now) })
    else if (c.kind === 'question') {
      const qid = c.id.slice(c.id.lastIndexOf('.') + 1)
      const answer = answers.find(a => a.id.endsWith(`.a.${qid}`))
      const until = answer?.start ?? now
      out.push({ span: c, kind: '提问', title: firstLine(c.output) || c.name, start: c.start, end: until, wait: { start: c.start, end: until } })
    } else if (c.kind === 'answer') out.push({ span: c, kind: '回答', title: firstLine(c.output) || c.name, start: c.start, end: c.start })
  }
  return out
}

const rowOf = (s: Span, now: number): Row => {
  const usage = s.usage === undefined ? undefined : s.usage.input + s.usage.output
  return {
    span: s,
    who: s.kind === 'check' ? '检查' : (s.meta['角色'] ?? s.name.split(' · ')[0]!),
    what: s.kind === 'check' ? s.name.replace(/^平台检查( · 第 \d+ 轮)? · /, '') : firstLine(s.output) || (s.meta['用途'] ?? s.name),
    start: s.start,
    end: endOf(s, now),
    failed: s.status === 'error',
    ...(s.kind === 'call' && usage !== undefined && usage > 0 ? { tokens: usage } : {}),
    steps: stepsOf(s, now),
  }
}

/** 这一轮的结果：还在等你、还在跑；否则看最后一行（通常是检查）有没有通过 */
const resultOf = (rows: Row[]): RoundResult =>
  rows.some(r => r.span.status === 'waiting') ? '等你回答' : rows.some(r => r.span.status === 'running') ? '进行中' : rows.at(-1)?.failed === true ? '没通过' : '完成'

/**
 * 一个阶段分成几轮：
 * - 对话节点的调用和检查记着第几轮（meta 的「轮次」），按它分；别的节点上的「轮次」是修正、验收的第几次，不用；
 * - 别的节点按「进来了几次」分：把整个任务的调用和检查按时间排好，这个阶段连续的一段算一轮，中间夹着别的阶段（例如被打回来）就是新的一轮。
 * 提问、回答这类不属于某次调用的，归到它开始时所在的那一轮
 */
export const roundsOf = (node: Span, root: Span, now: number): Round[] => {
  const rows = node.children.filter(isRow).sort((a, b) => a.start - b.start)
  if (rows.length === 0) return []
  // 只有对话节点的轮次是这个阶段自己的：修正、卡点打回后的修改也记着轮次，但那是修正、验收的第几次
  const byRound = node.meta['类型'] === '对话节点' && rows.some(r => r.meta['轮次'] !== undefined)
  const keyOf = new Map<string, number>()
  if (byRound) {
    let last = Number(rows.find(r => r.meta['轮次'] !== undefined)!.meta['轮次'])
    for (const r of rows) {
      const k = r.meta['轮次']
      if (k !== undefined) last = Number(k)
      keyOf.set(r.id, last)
    }
  } else {
    const all = root.children.flatMap(n => n.children.filter(isRow).map(s => ({ s, node: n.id }))).sort((a, b) => a.s.start - b.s.start)
    let visit = 0
    let inside = false
    for (const { s, node: id } of all) {
      if (id !== node.id) {
        inside = false
        continue
      }
      if (!inside) visit += 1
      inside = true
      keyOf.set(s.id, visit)
    }
  }
  const keys = [...new Set(rows.map(r => keyOf.get(r.id)!))].sort((a, b) => a - b)
  return keys.map((k, i) => {
    const mine = rows.filter(r => keyOf.get(r.id) === k).map(r => rowOf(r, now))
    const start = Math.min(...mine.map(r => r.start))
    const end = Math.max(...mine.map(r => r.end), ...mine.flatMap(r => r.steps.map(s => s.end)))
    return { n: byRound ? k : i + 1, result: resultOf(mine), start, end: Math.max(end, start + 1), rows: mine }
  })
}

/** 地址里的调用、步骤在哪个阶段、哪次调用里：给直达用 */
export const locate = (root: Span, id: string): { node: string; call: string; step?: string } | undefined => {
  for (const n of root.children)
    for (const r of n.children.filter(isRow)) {
      if (r.id === id) return { node: n.id, call: r.id }
      const hit = (s: Span): boolean => s.id === id || s.children.some(hit)
      if (r.children.some(hit)) return { node: n.id, call: r.id, step: id }
    }
  return undefined
}

/** 在树里按 id 找一个 span */
export const findSpan = (s: Span, id: string | undefined): Span | undefined => (id === undefined ? undefined : s.id === id ? s : s.children.map(c => findSpan(c, id)).find(x => x !== undefined))
