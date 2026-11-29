// 「等你处理」卡片列的纯逻辑（web/src/workbench/deck.ts）。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkbenchItem } from '../src/web/workbench.ts'
import { currentIndex, keyOf, titleOf } from '../web/src/workbench/deck.ts'
import { changesLine, historyLine } from '../web/src/workbench/GateCard.tsx'

const question = (taskId: string, qid: string): WorkbenchItem => ({ kind: 'question', taskId, title: '导出 CSV', repo: 'r', at: 1, question: { id: qid, source: 'agent', text: '?' } })

test('卡片的标识：同一件事每次刷新不变；同一个任务的下一个问题、下一次验收是新的一件', () => {
  assert.equal(keyOf(question('t1', 'q1')), keyOf(question('t1', 'q1')))
  assert.notEqual(keyOf(question('t1', 'q1')), keyOf(question('t1', 'q2')))
  const gate = (round: number): WorkbenchItem => ({ kind: 'gate', taskId: 't1', title: 'x', repo: 'r', node: 'accept', round, at: 1 })
  assert.notEqual(keyOf(gate(1)), keyOf(gate(2)))
  assert.notEqual(keyOf(gate(1)), keyOf(question('t1', 'q1')))
  assert.equal(keyOf({ kind: 'proposal', id: 3, target: { kind: 'workflow', name: 'standard' }, rationale: 'r', at: 1 }), 'proposal-3')
})

test('卡片的标题：提案写目标和理由的第一行；任务没有标题时写任务号', () => {
  assert.equal(titleOf({ kind: 'proposal', id: 3, target: { kind: 'workflow', name: 'standard' }, rationale: '加测试\n细节', at: 1 }), 'standard：加测试')
  assert.equal(titleOf({ ...question('t9', 'q1'), title: '' } as WorkbenchItem), 't9')
})

test('当前是第几张：顶边离列顶最近的那张', () => {
  const tops = [0, 300, 520, 900]
  assert.equal(currentIndex(tops, 0), 0)
  assert.equal(currentIndex(tops, 140), 0)
  assert.equal(currentIndex(tops, 160), 1)
  assert.equal(currentIndex(tops, 300), 1, '对齐到第 2 张时，第 3 张离得更远')
  assert.equal(currentIndex(tops, 2000), 3)
  assert.equal(currentIndex([], 0), 0)
})

test('验收卡片的改动：几个文件（含没列出的），加了几行、删了几行；没有改动时直说', () => {
  const f = (add: number, del: number) => ({ path: 'a', status: 'modified', add, del, binary: false }) as never
  assert.equal(changesLine({ base: 'a', head: 'b', files: [f(3, 1), f(2, 0)], omitted: 0 }), '2 个文件，+5 −1')
  assert.equal(changesLine({ base: 'a', head: 'b', files: [f(1, 1)], omitted: 4 }), '5 个文件（列出的 1 个 +1 −1）', '没全列出来时，行数只算列出的')
  assert.equal(changesLine({ base: 'a', head: 'b', files: [], omitted: 0 }), '没有改动')
})

test('验收卡片的之前：打回过几次；只通过过时写验收过几次；没有时是第一次验收', () => {
  assert.equal(historyLine([]), '第一次验收')
  assert.equal(historyLine([{ pass: false }, { pass: true }, { pass: false }]), '打回过 2 次')
  assert.equal(historyLine([{ pass: true }]), '验收过 1 次')
})
