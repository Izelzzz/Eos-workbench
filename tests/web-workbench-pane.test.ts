// 工作台右栏任务详情的纯逻辑（web/src/workbench/pane.ts）和阶段条组件（web/src/ui/stage-bar.tsx）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Span } from '../src/trace/types.ts'
import { StageBar } from '../web/src/ui/index.ts'
import { excerpt, feedOf, isActive, stagesOf } from '../web/src/workbench/pane.ts'

const span = (id: string, kind: Span['kind'], start: number, status: Span['status'], children: Span[] = [], end?: number): Span => ({
  id,
  kind,
  name: id,
  start,
  status,
  meta: {},
  children,
  ...(end === undefined ? {} : { end }),
})

test('过程：只列调用、检查、提问、回答、说明；还在进行的在最上面，其余新的在上', () => {
  const root = span('task', 'task', 0, 'running', [
    span('plan', 'node', 1, 'ok', [span('c1', 'call', 10, 'ok', [span('m1', 'model', 11, 'ok')], 20)]),
    span('build', 'node', 30, 'running', [
      span('c2', 'call', 30, 'error', [], undefined), // 重启时中断的调用：没有结束时间，但已经不在进行
      span('chk', 'check', 40, 'ok', [], 45),
      span('c3', 'call', 50, 'running'),
    ]),
  ])
  assert.deepEqual(
    feedOf(root).map(s => s.id),
    ['c3', 'chk', 'c2', 'c1'],
  )
  assert.equal(isActive(span('x', 'call', 0, 'waiting')), true)
  assert.equal(isActive(span('x', 'call', 0, 'error')), false, '中断的调用不算进行中')
})

test('过程：文字只取开头', () => {
  assert.equal(excerpt(undefined), '')
  assert.equal(excerpt('  短  '), '短')
  assert.equal(excerpt('一'.repeat(300)), `${'一'.repeat(280)}…`)
})

test('阶段条：每个工作流节点一段；完成的任务全部走过；没完成时第 done 个是正在走或停下的那段', () => {
  const nodes = ['plan', 'build', 'review', 'accept']
  const states = (done: number, status: Parameters<typeof stagesOf>[2]) => stagesOf(nodes, done, status).map(s => s.state)
  assert.deepEqual(states(0, 'running'), ['current', 'todo', 'todo', 'todo'], '还没开始的节点也在')
  assert.deepEqual(states(2, 'waiting_user'), ['done', 'done', 'current', 'todo'])
  assert.deepEqual(states(1, 'aborted'), ['done', 'current', 'todo', 'todo'], '中止的任务：走过的仍是走过')
  assert.deepEqual(states(4, 'done'), ['done', 'done', 'done', 'done'])
  assert.deepEqual(states(1, 'done'), ['done', 'done', 'done', 'done'])
})

test('StageBar：正在走的标 aria-current；等你处理时用强调色，否则浅墨色', () => {
  const stages = stagesOf(['plan', 'build', 'review'], 1, 'running')
  const html = renderToStaticMarkup(h(StageBar, { stages }))
  assert.match(html, /^<ol aria-label="阶段" data-slot="stage-bar"/)
  assert.equal((html.match(/<li/g) ?? []).length, 3)
  assert.match(html, /<li aria-current="step"[^>]*><span class="[^"]*bg-ink-3"><\/span><span[^>]*>build</)
  assert.doesNotMatch(html, /bg-accent/)
  assert.match(renderToStaticMarkup(h(StageBar, { stages, waiting: true })), /aria-current="step"[^>]*><span class="[^"]*bg-accent"/)
})
