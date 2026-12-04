// 对话里卡片的纯逻辑（web/src/chats/cards/cards.ts）：改到的阶段一处一行、处理过的结果说法。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proposalResult, stageLines, taskResult, telling } from '../web/src/chats/cards/cards.ts'

test('只列改到的阶段：新增的写在哪个阶段之后（删掉的不算），删掉和改了的带上改了什么', () => {
  const lines = stageLines({
    total: 4,
    changed: 3,
    other: [],
    stages: [
      { id: 'intro', kind: 'agent', change: 'added', details: [] },
      { id: 'plan', kind: 'agent', change: 'same', details: [] },
      { id: 'docs', kind: 'agent', change: 'removed', details: [] },
      { id: 'lint', kind: 'dialog', change: 'added', details: [] },
      { id: 'review', kind: 'dialog', change: 'modified', details: ['轮数 5 → 3'] },
    ],
  })
  assert.deepEqual(lines, [
    { id: 'intro', change: 'added', where: '在最前面', details: [] },
    { id: 'docs', change: 'removed', details: [] },
    { id: 'lint', change: 'added', where: '在 plan 之后', details: [] },
    { id: 'review', change: 'modified', details: ['轮数 5 → 3'] },
  ])
})

test('只说「改了」、不说改成什么的话不列：只改了工作说明的阶段留一行、不带说明；别的改动照列', () => {
  const lines = stageLines({
    total: 2,
    changed: 2,
    other: ['说明改了'],
    stages: [
      { id: 'spec', kind: 'agent', change: 'modified', details: ['工作说明改了'] },
      { id: 'review', kind: 'dialog', change: 'modified', details: ['工作说明改了', '轮数 5 → 3'] },
    ],
  })
  assert.deepEqual(lines, [
    { id: 'spec', change: 'modified', details: [] },
    { id: 'review', change: 'modified', details: ['轮数 5 → 3'] },
  ])
  assert.deepEqual(telling(['说明改了', '约定文档 研发约定 → 发布约定']), ['约定文档 研发约定 → 发布约定'])
})

test('处理过的卡片的结果（只给读屏）：还要人处理的没有结果', () => {
  const p = (state: string, proposal: Record<string, unknown> = {}) => ({ state, proposal })
  assert.equal(proposalResult(p('saved', { saved: { version: 13 } })), '已保存为第 13 版')
  assert.equal(proposalResult(p('dropped')), '没有保存')
  assert.equal(proposalResult(p('replaced')), '已经有新的一版')
  assert.equal(proposalResult(p('voided', { voided: '调用了别的工具' })), '已作废：调用了别的工具')
  for (const s of ['pending', 'stale', 'unanswered']) assert.equal(proposalResult(p(s)), undefined)
  assert.equal(taskResult(p('created', { created: { taskId: 't-1' } })), '已创建任务 t-1，进度在工作台')
  assert.equal(taskResult(p('dropped')), '没有创建')
  for (const s of ['pending', 'unanswered']) assert.equal(taskResult(p(s)), undefined)
})
