// 一组提问分步回答的纯逻辑（web/src/workbench/steps.ts）：步骤条、跳步、主按钮的字。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { primaryLabel, stepIndex, stepLabel, stepsOf, SUMMARY } from '../web/src/workbench/steps.ts'

const parts = [{ header: '范围' }, { header: '  ' }, {}]

test('步骤名：问题的标题；没有标题（或只有空白）时是「问题 N」', () => {
  assert.deepEqual(
    parts.map(stepLabel),
    ['范围', '问题 2', '问题 3'],
  )
})

test('步骤条：每个问题一步再加汇总；当前那步是 current，回答过的打勾，没回答的不管在前在后都是待办', () => {
  const states = (replies: string[], at: number) => stepsOf(parts, replies, at).map(s => `${s.key}:${s.state}`)
  assert.deepEqual(states(['', '', ''], 0), ['0:current', '1:todo', '2:todo', `${SUMMARY}:todo`])
  assert.deepEqual(states(['全部', '', 'UTF-8'], 1), ['0:done', '1:current', '2:done', `${SUMMARY}:todo`])
  assert.deepEqual(states(['全部', '', ''], 3), ['0:done', '1:todo', '2:todo', `${SUMMARY}:current`], '跳到汇总时，跳过的问题仍是待办')
  assert.equal(stepsOf(parts, ['', '', ''], 0).at(-1)!.label, '汇总')
})

test('点步骤条：问题那几步按下标，汇总是问题数', () => {
  assert.equal(stepIndex('1', 3), 1)
  assert.equal(stepIndex(SUMMARY, 3), 3)
})

test('主按钮：前面的问题是「继续」，最后一个问题是「看汇总」，汇总上是「回答」', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map(at => primaryLabel(at, 3)),
    ['继续', '继续', '看汇总', '回答'],
  )
  assert.deepEqual(
    [0, 1, 2].map(at => primaryLabel(at, 2)),
    ['继续', '看汇总', '回答'],
  )
})
