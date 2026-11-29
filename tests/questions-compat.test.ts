// 升级前的记录：每次提问只有一个问题（没有 items），回答只有一段文字（没有 answers）。升级后照样能回放、能显示、能接着回答。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Task } from '../src/engine/types.ts'
import { upgradeTask } from '../src/store/store.ts'
import { buildTrace } from '../src/trace/build.ts'
import type { Span, TraceEvent } from '../src/trace/types.ts'
import { partsOf } from '../web/src/workbench/QuestionFields.tsx'
import { Driver, workflow } from './helpers.ts'

// 升级前的真实任务：规划问了两次，每次一个问题
const raw = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'lru-task.json'), 'utf8')) as { task: Task; trace: { call: string; event: TraceEvent }[] }
const task = upgradeTask(raw.task)
const all = (s: Span): Span[] => [s, ...s.children.flatMap(all)]

test('旧记录：提问没有 items、回答没有 answers；回放出的提问和回答还是原来的文字', () => {
  const questions = task.log.flatMap(e => (e.type === 'question' ? [e.question] : []))
  const answers = task.log.flatMap(e => (e.type === 'answer' ? [e] : []))
  assert.equal(questions.length, 2)
  assert.ok(questions.every(q => q.items === undefined) && answers.every(a => a.answers === undefined))
  const spans = all(buildTrace(task, raw.trace))
  assert.deepEqual(
    spans.filter(s => s.kind === 'question').map(s => s.output),
    questions.map(q => q.text),
  )
  assert.deepEqual(
    spans.filter(s => s.kind === 'answer').map(s => s.output),
    answers.map(a => a.text),
  )
})

test('旧记录的提问在网页上是一个问题，选项照旧', () => {
  const q = task.log.find(e => e.type === 'question')!
  assert.ok(q.type === 'question')
  assert.deepEqual(partsOf(q.question), [{ text: q.question.text, options: q.question.options!.map(label => ({ label })) }])
})

test('升级前提的、还没回答的问题：照旧用一段文字回答，记下的回答没有 answers', () => {
  const d = new Driver(workflow({ maxRounds: 1, escalate: true }))
  d.send({ kind: 'asked', call: d.pending.id, question: { id: 'n1', text: '红色还是绿色？', options: ['红色', '绿色'] } })
  assert.equal(d.task.question?.items, undefined)
  d.send({ kind: 'answered', questionId: d.task.question!.id, text: '绿色' })
  const last = d.task.log.at(-1)
  assert.deepEqual(last?.type === 'answer' && [last.text, last.answers], ['绿色', undefined])
})
