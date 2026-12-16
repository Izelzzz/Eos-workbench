// 任务详情「过程」瀑布图的纯逻辑（web/src/task/process.ts）
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Task } from '../src/engine/types.ts'
import { upgradeTask } from '../src/store/store.ts'
import { buildTrace } from '../src/trace/build.ts'
import type { Span, TraceEvent } from '../src/trace/types.ts'
import { findSpan, locate, roundsOf, stepsOf } from '../web/src/task/process.ts'

// 真实任务：LRU 缓存，规划问了两个问题，评审第一轮通过（和 tests/trace.test.ts 同一份）
const raw = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'lru-task.json'), 'utf8')) as { task: Task; trace: { call: string; event: TraceEvent }[] }
const root = buildTrace(upgradeTask(raw.task), raw.trace)
const node = (id: string) => root.children.find(n => n.id === id)!

const s = (id: string, kind: Span['kind'], start: number, end: number | undefined, extra: Partial<Span> = {}, children: Span[] = []): Span => ({
  id,
  kind,
  name: id,
  start,
  status: end === undefined ? 'running' : 'ok',
  meta: {},
  children,
  ...(end === undefined ? {} : { end }),
  ...extra,
})

test('一轮的时间轴从这一轮第一行开始，到最后一行（或最后一步）结束；每一行都落在轴上', () => {
  for (const n of root.children)
    for (const r of roundsOf(n, root, Date.now())) {
      assert.ok(r.end > r.start)
      for (const row of r.rows) {
        assert.ok(row.start >= r.start && row.end <= r.end, `${row.span.id} 在第 ${r.n} 轮的轴上`)
        for (const st of row.steps) assert.ok(st.start >= r.start && st.end <= r.end && st.end >= st.start, `${st.span.id}`)
      }
    }
})

test('规划的调用：谁、做了什么、token；每一次模型请求和工具都是一步；提问带着等你回答的那段时间，回答是一个时刻', () => {
  const [round] = roundsOf(node('plan'), root, Date.now())
  const row = round!.rows[0]!
  assert.equal(row.who, 'planner')
  assert.ok(row.what !== '' && !row.what.includes('\n'))
  assert.ok(row.tokens !== undefined && row.tokens > 0)
  const kinds = row.steps.map(x => x.kind)
  assert.ok(kinds.includes('模型') && kinds.includes('提问') && kinds.includes('回答'))
  const ask = row.steps.find(x => x.kind === '提问')!
  const answer = row.steps.find(x => x.kind === '回答')!
  assert.deepEqual(ask.wait, { start: ask.start, end: answer.start }, '等你回答：从提问到回答')
  assert.equal(answer.end, answer.start)
  assert.equal(round!.result, '完成')
})

test('评审节点按记下的轮次分轮', () => {
  const rounds = roundsOf(node('review'), root, Date.now())
  assert.deepEqual(
    rounds.map(r => r.n),
    [1],
  )
})

test('没记轮次的阶段按进来几次分轮：中间被别的阶段打断（例如打回来改）就是新的一轮；检查没通过的一轮是「没通过」', () => {
  const check = (id: string, t: number, ok: boolean) => s(id, 'check', t, t + 1, { status: ok ? 'ok' : 'error', name: `平台检查 · ${ok ? '通过' : '没有通过'}` })
  const call = (id: string, t: number, role: string) => s(id, 'call', t, t + 5, { meta: { 角色: role }, output: `\n## **做完了** ${id}\n细节` })
  // c3 是修正：记着「第 1 轮」（第 1 次修正），但 dev 不是对话节点，照样按进来几次分
  const dev = s('dev', 'node', 10, 60, { meta: { 类型: 'agent 节点' } }, [
    call('c1', 10, 'dev'),
    check('k1', 16, false),
    { ...call('c3', 40, 'dev'), meta: { 角色: 'dev', 轮次: '1' } },
    check('k2', 46, true),
  ])
  const review = s('review', 'node', 20, 30, {}, [call('c2', 20, 'rev')])
  const tree = s('t', 'task', 10, 60, {}, [dev, review])
  const rounds = roundsOf(dev, tree, 100)
  assert.deepEqual(
    rounds.map(r => [r.n, r.result, r.rows.map(x => x.span.id)]),
    [
      [1, '没通过', ['c1', 'k1']],
      [2, '完成', ['c3', 'k2']],
    ],
  )
  assert.deepEqual([rounds[0]!.rows[0]!.what, rounds[0]!.rows[1]!.who, rounds[0]!.rows[1]!.what], ['做完了 c1', '检查', '没有通过'])
})

test('还在进行的调用画到现在；还没回答的提问一直等到现在，这一轮是「等你回答」', () => {
  const q = s('c1.q1', 'question', 50, 50, { output: '用哪个名字？' })
  const c1 = s('c1', 'call', 40, undefined, { status: 'waiting', meta: { 角色: 'dev' } }, [s('c1.s1', 'model', 41, undefined), q])
  const n = s('dev', 'node', 40, undefined, {}, [c1])
  const [r] = roundsOf(n, s('t', 'task', 40, undefined, {}, [n]), 90)
  assert.equal(r!.result, '等你回答')
  assert.equal(r!.rows[0]!.end, 90)
  const ask = stepsOf(c1, 90).find(x => x.kind === '提问')!
  assert.deepEqual([ask.title, ask.wait], ['用哪个名字？', { start: 50, end: 90 }])
})

test('直达：调用找到它的阶段；步骤找到它的阶段和调用；找不到时是 undefined', () => {
  const call = node('build').children.find(c => c.kind === 'call')!
  const step = call.children.find(c => c.kind === 'model')!
  assert.deepEqual(locate(root, call.id), { node: 'build', call: call.id })
  assert.deepEqual(locate(root, step.id), { node: 'build', call: call.id, step: step.id })
  assert.equal(locate(root, 'nope'), undefined)
  assert.equal(findSpan(root, step.id), step)
})

test('阶段上记下的事（验收结论、修正、流程里的提问和回答）按时间归到所在的那一轮，是一行；只有这些的阶段（人验收的卡点）也算一轮', () => {
  const note = (id: string, t: number, name: string) => s(id, 'note', t, t, { name })
  const gate = s('accept', 'node', 10, 30, { meta: { 类型: '卡点' } }, [note('accept.decision1', 10, '第 1 次验收打回（人）'), note('accept.decision2', 30, '第 2 次验收通过（人）')])
  const [only] = roundsOf(gate, s('t', 'task', 10, 30, {}, [gate]), 100)
  assert.deepEqual(
    only!.rows.map(r => [r.instant, r.who, r.what]),
    [
      [true, '说明', '第 1 次验收打回（人）'],
      [true, '说明', '第 2 次验收通过（人）'],
    ],
  )
  const q = s('dlg.q1', 'question', 25, 25, { output: '5 轮都没通过，怎么办？' })
  const call = s('c1', 'call', 10, 20, { meta: { 角色: 'dev' }, output: '改好了' })
  const dlg = s('dlg', 'node', 10, undefined, { meta: { 类型: '对话节点' } }, [call, q])
  const [r1] = roundsOf(dlg, s('t', 'task', 10, undefined, {}, [dlg]), 100)
  const ask = r1!.rows.find(r => r.span.kind === 'question')!
  assert.deepEqual([ask.what, ask.wait, r1!.result], ['5 轮都没通过，怎么办？', { start: 25, end: 100, unanswered: true }, '等你回答'])
  assert.deepEqual(locate(s('t', 'task', 10, 30, {}, [gate]), 'accept.decision2'), { node: 'accept', call: 'accept.decision2', step: 'accept.decision2' })
})

test('还在跑的检查：「做了什么」写进行中，不是原样的名字', () => {
  const k = s('k1', 'check', 10, undefined, { name: '平台检查 · 第 2 轮' })
  const n = s('dlg', 'node', 10, undefined, {}, [k])
  assert.equal(roundsOf(n, s('t', 'task', 10, undefined, {}, [n]), 50)[0]!.rows[0]!.what, '进行中')
})

test('一次调用在一行里写什么：回复里有带 summary 的 JSON 时用它；否则跳过代码块围栏和只有括号的行', () => {
  const row = (output: string) => {
    const c = s('c1', 'call', 10, 20, { meta: { 角色: 'reviewer' }, output })
    const n = s('review', 'node', 10, 20, {}, [c])
    return roundsOf(n, s('t', 'task', 10, 20, {}, [n]), 30)[0]!.rows[0]!.what
  }
  assert.equal(row('```json\n{"verdict":"pass","summary":"实现正确，\\"边界\\"都覆盖了","issues":[]}\n```'), '实现正确，"边界"都覆盖了')
  assert.equal(row('```\n{\n```\n改了 src/a.js'), '改了 src/a.js')
})

test('还没开始、没有时间（记成 0）的检查不拿来定时间轴，画在这一轮的开头', () => {
  const call = s('c1', 'call', 1000, 1100, { meta: { 角色: 'dev' }, output: '好了' })
  const pending = s('k1', 'check', 0, undefined, { name: '平台检查' })
  const n = s('dev', 'node', 1000, undefined, {}, [call, pending])
  const [r] = roundsOf(n, s('t', 'task', 1000, undefined, {}, [n]), 1200)
  assert.equal(r!.start, 1000)
  assert.ok(r!.rows.every(x => x.start >= 1000))
})

test('summary 里的转义按 JSON 字符串还原，多行时只取第一行', () => {
  const c = s('c1', 'call', 10, 20, { meta: { 角色: 'reviewer' }, output: '{"summary":"第一行\\n第二行 \\u4e2d"}' })
  const n = s('review', 'node', 10, 20, {}, [c])
  assert.equal(roundsOf(n, s('t', 'task', 10, 20, {}, [n]), 30)[0]!.rows[0]!.what, '第一行')
})

test('没记开始时间的调用从它最早的一步算起；时间轴从这一轮最早的已知时刻开始，步骤不会落到轴外面', () => {
  // 早于时间轴的提问：调用没有开始时间（0），里面的提问在 1000，现在是 5000
  const q = s('c1.q1', 'question', 1000, 1000, { output: '要不要包含已中止的任务？' })
  const call = s('c1', 'call', 0, undefined, { status: 'waiting', meta: { 角色: 'dev' } }, [q])
  const n = s('build', 'node', 0, undefined, {}, [call])
  const [r] = roundsOf(n, s('t', 'task', 0, undefined, {}, [n]), 5000)
  assert.equal(r!.start, 1000)
  assert.equal(r!.rows[0]!.start, 1000)
  for (const st of r!.rows[0]!.steps) assert.ok(st.start >= r!.start && st.end <= r!.end)
})
