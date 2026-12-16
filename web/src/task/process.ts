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
  /** 不是调用或检查，是阶段上记下的一件事（验收结论、修正、说明、流程里的提问和回答）：一个时刻，没有步骤，点它看详情 */
  instant?: boolean
  /** 流程里的提问：从提问到回答（还没回答时到现在）等你的那段时间；unanswered 是还没回答 */
  wait?: { start: number; end: number; unanswered: boolean }
}

export type RoundResult = '进行中' | '等你回答' | '没通过' | '完成'
export type Round = { n: number; result: RoundResult; start: number; end: number; rows: Row[] }

const isRow = (s: Span) => s.kind === 'call' || s.kind === 'check'
const endOf = (s: Span, now: number) => s.end ?? Math.max(now, s.start)
/** 按 JSON 字符串的规则还原转义（\"、\n、\u…）；不是合法的 JSON 字符串时原样用 */
const unescape = (raw: string): string => {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
  }
}

/**
 * 一次调用的回复在一行里怎么写：回复里有带 summary 的 JSON（例如评审的结论）时用 summary；
 * 否则是第一行有字的内容，跳过代码块的围栏和只有括号的行
 */
const summaryOf = (text: string | undefined) => {
  const json = /"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text ?? '')?.[1]
  if (json !== undefined && json.trim() !== '') {
    // 按 JSON 字符串的规则还原转义（\"、\n、\u…）；还原不了时原样用
    return firstLine(unescape(json))
  }
  return firstLine(
    (text ?? '')
      .split('\n')
      .filter(l => !/^\s*(```|[{}[\]],?\s*$)/.test(l))
      .join('\n'),
  )
}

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
    // 检查的名字是「平台检查（· 第 N 轮）· 通过 / 没有通过」，还在跑的检查没有结果那一段
    what: s.kind === 'check' ? s.name.replace(/^平台检查( · 第 \d+ 轮)?( · )?/, '') || '进行中' : summaryOf(s.output) || (s.meta['用途'] ?? s.name),
    start: s.start,
    end: endOf(s, now),
    failed: s.status === 'error',
    ...(s.kind === 'call' && usage !== undefined && usage > 0 ? { tokens: usage } : {}),
    steps: stepsOf(s, now),
  }
}

const INSTANT: Partial<Record<Span['kind'], string>> = { note: '说明', question: '提问', answer: '回答' }

/** 阶段上记下的一件事：验收结论、修正、说明的名字本身就是内容；流程里的提问和回答看它的文字 */
const instantOf = (s: Span, answers: Span[], now: number): Row => {
  const qid = s.id.slice(s.id.lastIndexOf('.') + 1)
  const answered = answers.find(a => a.id.endsWith(`.a.${qid}`))?.start
  const until = s.kind === 'question' ? (answered ?? now) : s.start
  return {
    span: s,
    who: INSTANT[s.kind] ?? s.kind,
    what: s.kind === 'note' ? s.name : firstLine(s.output) || s.name,
    start: s.start,
    end: until,
    failed: false,
    steps: [],
    instant: true,
    ...(s.kind === 'question' ? { wait: { start: s.start, end: until, unanswered: answered === undefined } } : {}),
  }
}

/** 这一轮的结果：还在等你、还在跑；否则看最后一次调用或检查有没有通过 */
const resultOf = (rows: Row[]): RoundResult => {
  const work = rows.filter(r => r.instant !== true)
  if (rows.some(r => r.span.status === 'waiting' || r.wait?.unanswered === true)) return '等你回答'
  return work.some(r => r.span.status === 'running') ? '进行中' : work.at(-1)?.failed === true ? '没通过' : '完成'
}

/** 一轮从哪里开始。没有时间（记成 0）的行不拿来定时间轴：有步骤的从最早的一步算，没有的挪到这一轮的开头 */
const startOf = (rows: Row[], now: number): number => {
  // 没有开始时间的调用（例如很早的 trace 没记调用开始）：从它里面最早的一步算起
  for (const r of rows) {
    const steps = r.steps.map(x => x.start).filter(t => t > 0)
    if (r.start <= 0 && steps.length > 0) r.start = Math.min(...steps)
  }
  // 时间轴从这一轮里最早的已知时刻开始：行和行里的步骤都算，步骤不会落到轴的左边外面
  const known = rows.flatMap(r => [r.start, ...r.steps.map(x => x.start)]).filter(t => t > 0)
  const start = known.length === 0 ? now : Math.min(...known)
  for (const r of rows) if (r.start <= 0) Object.assign(r, { start, end: Math.max(r.end, start) })
  return start
}

/**
 * 一个阶段分成几轮：
 * - 对话节点的调用和检查记着第几轮（meta 的「轮次」），按它分；别的节点上的「轮次」是修正、验收的第几次，不用；
 * - 别的节点按「进来了几次」分：把整个任务的调用和检查按时间排好，这个阶段连续的一段算一轮，中间夹着别的阶段（例如被打回来）就是新的一轮。
 * 阶段上记下的事（验收结论、修正、说明、流程里的提问和回答）归到它发生时所在的那一轮；阶段上只有这些（例如人验收的卡点）时算一轮
 */
export const roundsOf = (node: Span, root: Span, now: number): Round[] => {
  const rows = node.children.filter(isRow).sort((a, b) => a.start - b.start)
  const others = node.children.filter(c => !isRow(c)).sort((a, b) => a.start - b.start)
  const answers = others.filter(c => c.kind === 'answer')
  if (rows.length === 0) {
    if (others.length === 0) return []
    const mine = others.map(o => instantOf(o, answers, now))
    const start = startOf(mine, now)
    return [{ n: 1, result: resultOf(mine), start, end: Math.max(start + 1, ...mine.map(r => r.end)), rows: mine }]
  }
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
  // 阶段上记下的事：归到在它之前最近开始的那一行所在的一轮；比所有行都早的归到第一轮
  for (const o of others) keyOf.set(o.id, keyOf.get(rows.filter(r => r.start <= o.start).at(-1)?.id ?? rows[0]!.id)!)
  const keys = [...new Set(rows.map(r => keyOf.get(r.id)!))].sort((a, b) => a - b)
  return keys.map((k, i) => {
    const mine = [...rows.filter(r => keyOf.get(r.id) === k).map(r => rowOf(r, now)), ...others.filter(o => keyOf.get(o.id) === k).map(o => instantOf(o, answers, now))].sort(
      (a, b) => a.start - b.start,
    )
    const start = startOf(mine, now)
    const end = Math.max(...mine.map(r => r.end), ...mine.flatMap(r => r.steps.map(s => s.end)))
    return { n: byRound ? k : i + 1, result: resultOf(mine), start, end: Math.max(end, start + 1), rows: mine }
  })
}

/** 地址里的调用、步骤在哪个阶段、哪次调用里：给直达用 */
export const locate = (root: Span, id: string): { node: string; call: string; step?: string } | undefined => {
  for (const n of root.children)
    for (const r of n.children) {
      // 阶段上记下的事没有步骤：它自己既是那一行，也是选中的那一步
      if (!isRow(r)) {
        if (r.id === id) return { node: n.id, call: r.id, step: r.id }
        continue
      }
      if (r.id === id) return { node: n.id, call: r.id }
      const hit = (s: Span): boolean => s.id === id || s.children.some(hit)
      if (r.children.some(hit)) return { node: n.id, call: r.id, step: id }
    }
  return undefined
}

/** 在树里按 id 找一个 span */
export const findSpan = (s: Span, id: string | undefined): Span | undefined => (id === undefined ? undefined : s.id === id ? s : s.children.map(c => findSpan(c, id)).find(x => x !== undefined))
