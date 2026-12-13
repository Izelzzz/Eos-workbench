// 任务详情页的纯逻辑：阶段的状态、右栏的基本信息和做过的决定、用量。页面和测试共用（tests/web-task.test.ts）
import type { Span, TaskDetail } from '../api.ts'

export type StageState = 'passed' | 'running' | 'waiting' | 'failed' | 'todo'

/** 画板上的一个阶段：名字、角色、状态，和状态旁边的一句话 */
export type StageView = { id: string; role?: string; state: StageState; note: string }

const STATE: Record<Span['status'], StageState> = { ok: 'passed', running: 'running', waiting: 'waiting', error: 'failed', pending: 'todo' }

/** 时长的中文说法：不到 1 分钟按秒，之后按分钟、小时 */
export const span = (ms: number): string => {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${Math.max(1, s)} 秒`
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m} 分钟`
  return m % 60 === 0 ? `${m / 60} 小时` : `${Math.floor(m / 60)} 小时 ${m % 60} 分钟`
}

/** 每个阶段：按流程图的顺序，状态来自 trace 里对应的节点，时长来自按阶段的指标 */
export const stagesOf = (t: TaskDetail): StageView[] => {
  const nodes = new Map(t.trace.children.map(n => [n.id, n]))
  const wall = new Map(t.metrics.stages.map(s => [s.node, s.wallMs]))
  return t.graph.nodes.map(n => {
    const state = STATE[nodes.get(n.id)?.status ?? 'pending']
    const ms = wall.get(n.id)
    const note =
      state === 'waiting'
        ? t.status === 'waiting_accept'
          ? '等你验收'
          : '等你回答'
        : state === 'running'
          ? '进行中'
          : state === 'failed'
            ? t.status === 'aborted'
              ? '已中止'
              : '失败'
            : state === 'passed' && ms !== undefined
              ? span(ms)
              : ''
    return { id: n.id, ...(n.role === undefined ? {} : { role: n.role }), state, note }
  })
}

/** 页面一打开选中哪个阶段：正在走（或停下）的那个；全部走完时是最后一个 */
export const currentStage = (stages: StageView[]): string | undefined => (stages.find(s => s.state !== 'passed') ?? stages.at(-1))?.id

/** 任务名：需求的第一行（和工作台一致） */
export const titleOf = (request: string): string => request.split('\n')[0]!.trim()

/** 一个决定：在哪个阶段、什么时候，问的是什么（或验收的是什么），你的回答（或结论） */
export type Decision = { node: string; at: number; ask: string; answer: string; note?: string }

const CORRECTION: Record<TaskDetail['corrections'][number]['state'], string> = { running: '进行中', done: '完成', failed: '失败，重试后接着做', aborted: '已中止，没做完' }

/**
 * 决策记录：回答过的提问、人在卡点上的结论、提交过的修正，按时间先后。
 * 提问和回答在 trace 里是成对的 question / answer（回答的 id 是「a.」加提问的 id）
 */
export const decisionsOf = (t: TaskDetail): Decision[] => {
  const out: Decision[] = []
  for (const node of t.trace.children) {
    const all: Span[] = []
    const walk = (s: Span) => {
      all.push(s)
      s.children.forEach(walk)
    }
    node.children.forEach(walk)
    for (const a of all.filter(s => s.kind === 'answer')) {
      const q = all.find(s => s.kind === 'question' && a.id.endsWith(`.a.${s.id.slice(s.id.lastIndexOf('.') + 1)}`))
      const ask = q?.output ?? ''
      const answer = a.output ?? ''
      // 一组提问的回答是「序号. 【标题】问题：回答」一行一个，已经带着问题：不再重复列一遍
      const repeated = ask !== '' && ask.split('\n').every(l => l.trim() === '' || answer.includes(l.trim()))
      out.push({ node: node.id, at: a.start, ask: repeated ? '' : ask, answer })
    }
    for (const s of node.children.filter(s => s.kind === 'note' && /^第 \d+ 次验收(通过|打回)（人）$/.test(s.name)))
      out.push({ node: node.id, at: s.start, ask: s.name.replace(/（人）$/, ''), answer: s.output ?? (s.name.includes('通过') ? '通过' : '打回') })
  }
  // 修正：进行到哪，完成后改到了哪些文件
  for (const c of t.corrections)
    out.push({ node: c.node, at: c.at, ask: `第 ${c.round} 次修正`, answer: c.text, note: [CORRECTION[c.state], ...(c.files.length === 0 ? [] : [`改了 ${c.files.join('、')}`])].join(' · ') })
  return out.sort((a, b) => a.at - b.at)
}

/** 用量：每个阶段的时长、token（输入 + 输出）、调用次数；还没走到的阶段不列 */
export type UsageRow = { node: string; ms: number; tokens: number; calls: number }
export const usageOf = (t: TaskDetail): { rows: UsageRow[]; ms: number; tokens: number } => {
  const rows = t.metrics.stages.map(s => ({ node: s.node, ms: s.wallMs, tokens: s.usage.input + s.usage.output, calls: s.calls }))
  return { rows, ms: t.metrics.elapsedMs, tokens: t.metrics.total.usage.input + t.metrics.total.usage.output }
}

/** 任务在等你：等验收、等回答 */
export const isWaiting = (t: TaskDetail) => t.status === 'waiting_accept' || t.status === 'waiting_user'
/** 页面上有等你处理的卡片（验收或提问）：处理完由平台让任务接着跑 */
export const hasCard = (t: TaskDetail) => (t.status === 'waiting_accept' && t.gate?.waiting === true) || (t.status === 'waiting_user' && t.question !== undefined)
/** 还会变的状态：页面每 2 秒刷新 */
export const isLive = (t: TaskDetail) => t.status === 'running' || isWaiting(t)
