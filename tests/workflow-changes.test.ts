// 提议改了什么（src/workflow/changes.ts）：工作流按阶段、模板按字段；画板的流程图。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTemplate } from '../src/workflow/agent.ts'
import { flowGraph, templateChanges, workflowChanges } from '../src/workflow/changes.ts'
import { parseWorkflow } from '../src/workflow/parse.ts'
import { proposalChanges } from '../src/web/chat.ts'

const wf = (nodes: string, roles = '  planner: { prompt: 你负责规划 }\n  dev: { prompt: 你负责开发, write: worktree }\n  rev: { prompt: 你负责评审 }', extra = '') => {
  const r = parseWorkflow(`name: t\n${extra}roles:\n${roles}\nnodes:\n${nodes}`)
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors))
  return r.workflow
}
const PLAN = '  - { id: plan, kind: agent, role: planner, task: 写方案 }\n'
const BUILD = '  - { id: build, kind: agent, role: dev, task: 实现, inputs: [plan] }\n'
const REVIEW = (rounds = 5) => `  - { id: review, kind: dialog, role: rev, with: build, maxRounds: ${rounds}, task: 评审, escalate: plan }\n`
const DOCS = '  - { id: docs, kind: agent, role: dev, task: 写文档 }\n'

test('没改的阶段是 same；改了的写明改了什么，一处一条', () => {
  const before = wf(PLAN + BUILD + REVIEW(5))
  const after = wf(PLAN + '  - { id: build, kind: agent, role: dev, task: 实现并补测试, inputs: [plan], maxFixes: 3, deliverables: [{ path: NOTES.md, sections: [改动] }] }\n' + REVIEW(3))
  const c = workflowChanges(before, after)
  assert.deepEqual(
    c.stages.map(s => [s.id, s.change]),
    [
      ['plan', 'same'],
      ['build', 'modified'],
      ['review', 'modified'],
    ],
  )
  assert.deepEqual(c.stages[1]!.details, ['工作说明改了', '检查：新增 1 条', `自动补齐 ${(before.nodes[1] as { maxFixes: number }).maxFixes} → 3 次`])
  assert.deepEqual(c.stages[2]!.details, ['轮数 5 → 3'])
  assert.deepEqual([c.total, c.changed, c.other], [3, 2, []])
})

test('新增的阶段按新版本的位置；删掉的插在它原来的前一个阶段后面', () => {
  const c = workflowChanges(wf(PLAN + BUILD + DOCS + REVIEW()), wf(PLAN + '  - { id: spec, kind: agent, role: planner, task: 写规格 }\n' + BUILD + REVIEW()))
  assert.deepEqual(
    c.stages.map(s => [s.id, s.change]),
    [
      ['plan', 'same'],
      ['spec', 'added'],
      ['build', 'same'],
      ['docs', 'removed'],
      ['review', 'same'],
    ],
  )
  assert.deepEqual([c.total, c.changed], [4, 2])
  // 删掉的是第一个阶段：放在最前面
  const first = workflowChanges(wf('  - { id: intro, kind: agent, role: planner, task: 介绍 }\n' + PLAN), wf(PLAN))
  assert.deepEqual(
    first.stages.map(s => [s.id, s.change]),
    [
      ['intro', 'removed'],
      ['plan', 'same'],
    ],
  )
})

test('角色：换了角色写「角色 a → b」；同一个角色的配置改了，列在用它的阶段下面', () => {
  const before = wf(PLAN + BUILD)
  const swapped = workflowChanges(before, wf(PLAN + '  - { id: build, kind: agent, role: planner, task: 实现, inputs: [plan] }\n'))
  assert.deepEqual(swapped.stages[1]!.details, ['角色 dev → planner'])
  const tuned = workflowChanges(
    before,
    wf(PLAN + BUILD, '  planner: { prompt: 你负责规划 }\n  dev: { prompt: 你负责开发并写测试, write: worktree, model: deepseek-pro, skills: [] }\n  rev: { prompt: 你负责评审 }'),
  )
  assert.deepEqual(tuned.stages[1]!.details, ['角色 dev：模型 默认 → deepseek-pro', '角色 dev：提示词改了'])
})

test('卡点换了验收人（人 → agent）：只写「验收人」一条，不另写角色', () => {
  const gate = (by: string) => wf(PLAN + BUILD + `  - { id: accept, kind: gate, with: build, task: 验收, ${by} }\n`)
  const c = workflowChanges(gate('by: human'), gate('by: agent, role: rev, maxRounds: 2'))
  assert.deepEqual(c.stages[2]!.details, ['验收人 人 → agent（最多打回 2 次）'])
})

test('新建的工作流（没有当前版本）：每个阶段都是新增；阶段以外的改动（说明）单独列', () => {
  const c = workflowChanges(undefined, wf(PLAN + BUILD))
  assert.deepEqual(
    c.stages.map(s => s.change),
    ['added', 'added'],
  )
  assert.deepEqual(workflowChanges(wf(PLAN), wf(PLAN, undefined, 'description: 新的说明\n')).other, ['说明改了'])
})

test('画板的流程图：节点按顺序连成一条线，对话不通过回到对话的对象、轮数用完回到重新确认的节点，卡点打回回到被验收的节点', () => {
  const g = flowGraph(wf(PLAN + BUILD + REVIEW(3) + '  - { id: accept, kind: gate, with: build, task: 验收, by: human }\n'))
  assert.deepEqual(
    g.nodes.map(n => [n.id, n.kind, n.role]),
    [
      ['plan', 'agent', 'planner'],
      ['build', 'agent', 'dev'],
      ['review', 'dialog', 'rev'],
      ['accept', 'gate', undefined],
    ],
  )
  assert.deepEqual(g.edges, [
    { from: 'plan', to: 'build', kind: 'next' },
    { from: 'build', to: 'review', kind: 'next' },
    { from: 'review', to: 'accept', kind: 'next' },
    { from: 'review', to: 'build', kind: 'back', label: '不通过' },
    { from: 'review', to: 'plan', kind: 'back', label: '3 轮不通过' },
    { from: 'accept', to: 'build', kind: 'back', label: '打回' },
  ])
})

test('Agent 模板按字段列出改动；新建的模板列出主要设置', () => {
  const t = (y: string) => {
    const r = parseTemplate(y)
    assert.ok(r.ok, JSON.stringify(!r.ok && r.errors))
    return r.template
  }
  const before = t('name: dev\nprompt: 你负责开发\nwrite: worktree\nwritePaths: [src/**]\nskills: []\n')
  const after = t('name: dev\ndescription: 开发\nprompt: 你负责开发，先写测试\nwrite: worktree\nwritePaths: [src/**, tests/**]\nmodel: deepseek-pro\ntools:\n  deny: [web]\nskills: []\n')
  assert.deepEqual(templateChanges(before, after), ['说明改了', '模型 默认 → deepseek-pro', '提示词改了', '可写路径 +tests/**', '去掉的工具组 +web'])
  assert.deepEqual(templateChanges(before, before), [])
  assert.deepEqual(templateChanges(undefined, after), ['新建，模型 deepseek-pro，写入 worktree'])
})

test('提议的改动：基于的版本找不到或解析不了时只给流程图，不把「修改」说成「新建」；提议本身解析不了时什么都不给', () => {
  const y = (nodes: string) => `name: t\nroles:\n  planner: { prompt: 你负责规划 }\n  dev: { prompt: 你负责开发, write: worktree }\nnodes:\n${nodes}`
  const after = y(PLAN + BUILD)
  const ok = proposalChanges({ kind: 'workflow', content: after, baseVersion: 1 }, y(PLAN), () => undefined)
  assert.deepEqual(
    ok.stages?.stages.map(s => s.change),
    ['same', 'added'],
  )
  for (const base of [undefined, 'name: t\nroles: {}\nnodes:\n  - { id: plan, kind: agent, role: 没有的角色, task: x }\n']) {
    const r = proposalChanges({ kind: 'workflow', content: after, baseVersion: 1 }, base, () => undefined)
    assert.deepEqual([r.stages, r.graph?.nodes.length], [undefined, 2])
  }
  assert.deepEqual(
    proposalChanges({ kind: 'workflow', content: after }, undefined, () => undefined).stages?.stages.map(s => s.change),
    ['added', 'added'],
    '新建的照样全是新增',
  )
  assert.deepEqual(
    proposalChanges({ kind: 'workflow', content: 'nodes: [' }, undefined, () => undefined),
    {},
  )
  assert.deepEqual(
    proposalChanges({ kind: 'template', content: 'name: dev\nprompt: 写代码\n', baseVersion: 2 }, 'name: dev\n', () => undefined),
    {},
  )
})
