// 任务详情页的纯逻辑（web/src/task/model.ts、route.ts）
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Span } from '../src/trace/types.ts'
import type { TaskDetail } from '../src/web/types.ts'
import { currentStage, decisionsOf, span as spanText, stagesOf, usageOf } from '../web/src/task/model.ts'
import { parseTaskRoute, taskHref } from '../web/src/task/route.ts'

const s = (id: string, kind: Span['kind'], start: number, status: Span['status'], children: Span[] = [], extra: Partial<Span> = {}): Span => ({
  id,
  kind,
  name: id,
  start,
  status,
  meta: {},
  children,
  ...extra,
})
const usage = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 })
const stage = (node: string, wallMs: number, calls: number) => ({
  node,
  calls,
  checks: 0,
  usage: usage(calls * 100, calls * 10),
  agentMs: 0,
  runningMs: 0,
  checkMs: 0,
  waitUserMs: 0,
  blockedMs: 0,
  overheadMs: 0,
  wallMs,
  open: false,
})

const task = (o: Partial<TaskDetail> & { nodes: Span[] }): TaskDetail =>
  ({
    id: 't1',
    status: 'running',
    request: '加筛选\n细节',
    corrections: [],
    graph: { nodes: o.nodes.map(n => ({ id: n.id, kind: 'agent' })), edges: [] },
    trace: s('t1', 'task', 1, 'running', o.nodes),
    metrics: {
      stages: [],
      roles: [],
      total: { calls: 0, checks: 0, usage: usage(0, 0), agentMs: 0, runningMs: 0, checkMs: 0, waitUserMs: 0, blockedMs: 0, overheadMs: 0, wallMs: 0 },
      elapsedMs: 0,
      betweenMs: 0,
    },
    ...o,
  }) as unknown as TaskDetail

test('阶段：按流程图的顺序；走完的写用时，停下等人的写等你验收或回答，没走到的空着', () => {
  const t = task({
    status: 'waiting_accept',
    nodes: [s('spec', 'node', 1, 'ok'), s('dev', 'node', 2, 'ok'), s('accept', 'node', 3, 'waiting'), s('deliver', 'node', 0, 'pending')],
    metrics: { ...task({ nodes: [] }).metrics, stages: [stage('spec', 240_000, 1), stage('dev', 30_000, 2)] },
  })
  const stages = stagesOf(t)
  assert.deepEqual(
    stages.map(x => [x.id, x.state, x.note]),
    [
      ['spec', 'passed', '4 分钟'],
      ['dev', 'passed', '30 秒'],
      ['accept', 'waiting', '等你验收'],
      ['deliver', 'todo', ''],
    ],
  )
  assert.equal(currentStage(stages), 'accept', '一打开选中停下的阶段')
  assert.equal(currentStage(stagesOf(task({ status: 'done', nodes: [s('a', 'node', 1, 'ok'), s('b', 'node', 2, 'ok')] }))), 'b', '全部走完时选中最后一个')
  assert.equal(stagesOf(task({ status: 'waiting_user', nodes: [s('a', 'node', 1, 'waiting')] }))[0]!.note, '等你回答')
  assert.equal(stagesOf(task({ status: 'aborted', nodes: [s('a', 'node', 1, 'error')] }))[0]!.note, '已中止')
})

test('时长的说法：秒、分钟、小时；进位时不出现 60 秒、60 分钟', () => {
  assert.deepEqual([400, 59_000, 59_600, 125_000, 3_570_000, 3_600_000, 5_400_000, 7_180_000].map(spanText), ['1 秒', '59 秒', '1 分钟', '2 分钟', '1 小时', '1 小时', '1 小时 30 分钟', '2 小时'])
})

test('你做过的决定：回答的提问（调用里的和流程里的）、人在卡点上的结论、修正，按时间先后；agent 的验收不算；一组提问的回答已经带着问题时不再重复', () => {
  const t = task({
    nodes: [
      s('plan', 'node', 1, 'ok', [s('c1', 'call', 1, 'ok', [s('c1.q1', 'question', 5, 'ok', [], { output: '用 sum 还是 total？' }), s('c1.a.q1', 'answer', 9, 'ok', [], { output: 'sum' })])]),
      s('build', 'node', 15, 'ok', [
        s('c2', 'call', 15, 'ok', [
          s('c2.q3', 'question', 16, 'ok', [], { output: '1. 【命名】用哪个？\n2. 【边界】NaN 怎么办？' }),
          s('c2.a.q3', 'answer', 17, 'ok', [], { output: '1. 【命名】用哪个？：sum\n2. 【边界】NaN 怎么办？：抛错' }),
        ]),
      ]),
      s('accept', 'node', 20, 'ok', [
        s('accept.decision3', 'note', 30, 'ok', [], { name: '第 1 次验收打回（人）', output: '补测试' }),
        s('accept.decision4', 'note', 31, 'ok', [], { name: '第 1 次验收通过（reviewer）' }),
        s('accept.decision7', 'note', 40, 'ok', [], { name: '第 2 次验收通过（人）' }),
        s('accept.q2', 'question', 25, 'ok', [], { output: '要不要继续？' }),
        s('accept.a.q2', 'answer', 26, 'ok', [], { output: '继续' }),
      ]),
    ],
    corrections: [{ round: 1, node: 'plan', text: '改个名字', at: 50, state: 'done', replies: [], files: ['a.js', 'b.md'] }],
  })
  assert.deepEqual(
    decisionsOf(t).map(d => [d.node, d.ask, d.answer, ...(d.note === undefined ? [] : [d.note])]),
    [
      ['plan', '用 sum 还是 total？', 'sum'],
      ['build', '', '1. 【命名】用哪个？：sum\n2. 【边界】NaN 怎么办？：抛错'],
      ['accept', '要不要继续？', '继续'],
      ['accept', '第 1 次验收打回', '补测试'],
      ['accept', '第 2 次验收通过', '通过'],
      ['plan', '第 1 次修正', '改个名字', '完成 · 改了 a.js、b.md'],
    ],
  )
})

test('用量：每个阶段的时长、输入加输出的 token、调用次数', () => {
  const t = task({ nodes: [], metrics: { ...task({ nodes: [] }).metrics, stages: [stage('a', 1000, 2)], elapsedMs: 5000, total: { ...task({ nodes: [] }).metrics.total, usage: usage(300, 30) } } })
  assert.deepEqual(usageOf(t), { rows: [{ node: 'a', ms: 1000, tokens: 220, calls: 2 }], ms: 5000, tokens: 330 })
})

test('地址：#/tasks/<任务> 照旧能打开；阶段、调用、步骤都可以不写，写了的原样带回', () => {
  assert.deepEqual(parseTaskRoute('#/tasks/t-0142'), { id: 't-0142' })
  assert.deepEqual(parseTaskRoute('#/tasks/t-0142?node=dev&call=c7&step=c7.t.call_1%2Fx'), { id: 't-0142', node: 'dev', call: 'c7', step: 'c7.t.call_1/x' })
  assert.deepEqual(parseTaskRoute('#/tasks/t1?call=c3&node='), { id: 't1', call: 'c3' }, '空的参数当成没写')
  assert.equal(parseTaskRoute('#/tasks'), undefined)
  assert.deepEqual(parseTaskRoute('#/tasks/t1/x?node=a'), { id: 't1', node: 'a' }, '任务编号后面多出的路径和旧页面一样忽略')
  for (const r of [{ id: 't1' }, { id: 't1', node: '开发 阶段', call: 'c2', step: 'c2.t.a&b' }]) assert.deepEqual(parseTaskRoute(taskHref(r)), r)
})
