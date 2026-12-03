// 画板的纯逻辑（web/src/chats/canvas.ts）：节点放在哪、包括删掉的阶段、回头的连线落在哪一边。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canvasOf, positionOf } from '../web/src/chats/canvas.ts'

const graph = {
  nodes: [
    { id: 'plan', kind: 'agent' as const, role: 'planner' },
    { id: 'build', kind: 'agent' as const, role: 'dev' },
    { id: 'test', kind: 'dialog' as const },
    { id: 'review', kind: 'dialog' as const, role: 'rev' },
    { id: 'ship', kind: 'dialog' as const },
  ],
  edges: [
    { from: 'plan', to: 'build', kind: 'next' as const },
    { from: 'build', to: 'test', kind: 'next' as const },
    { from: 'test', to: 'review', kind: 'next' as const },
    { from: 'review', to: 'ship', kind: 'next' as const },
    { from: 'test', to: 'build', kind: 'back' as const, label: '不通过' },
    { from: 'ship', to: 'build', kind: 'back' as const, label: '不通过' },
  ],
}

test('节点每行 4 个（手机上 2 个），从左到右、从上到下', () => {
  assert.deepEqual(
    [0, 3, 4, 5].map(i => positionOf(i)),
    [
      { x: 0, y: 0 },
      { x: 768, y: 0 },
      { x: 0, y: 160 },
      { x: 256, y: 160 },
    ],
  )
  assert.deepEqual(
    [1, 2, 3].map(i => positionOf(i, 2)),
    [
      { x: 256, y: 0 },
      { x: 0, y: 160 },
      { x: 256, y: 160 },
    ],
  )
})

test('按改动清单的顺序放节点（删掉的阶段也画上）；没有改动清单时按流程图，都算没改', () => {
  const stages = {
    total: 5,
    changed: 2,
    other: [],
    stages: [
      {
        id: 'plan',
        kind: 'agent' as const,
        change: 'same' as const,
        details: [],
      },
      {
        id: 'docs',
        kind: 'agent' as const,
        change: 'removed' as const,
        details: [],
      },
      {
        id: 'build',
        kind: 'agent' as const,
        change: 'same' as const,
        details: [],
      },
      {
        id: 'test',
        kind: 'dialog' as const,
        change: 'same' as const,
        details: [],
      },
      {
        id: 'review',
        kind: 'dialog' as const,
        change: 'modified' as const,
        details: ['轮数 5 → 3'],
      },
      {
        id: 'ship',
        kind: 'dialog' as const,
        change: 'same' as const,
        details: [],
      },
    ],
  }
  const c = canvasOf(graph, stages)
  assert.deepEqual(
    c.nodes.map(n => [n.id, n.change, n.role]),
    [
      ['plan', 'same', 'planner'],
      ['docs', 'removed', undefined],
      ['build', 'same', 'dev'],
      ['test', 'same', undefined],
      ['review', 'modified', 'rev'],
      ['ship', 'same', undefined],
    ],
  )
  assert.deepEqual(
    canvasOf(graph, undefined).nodes.map(n => [n.id, n.change]),
    graph.nodes.map(n => [n.id, 'same']),
  )
})

test('连线：往下走的连左右；回头的是虚线，落到目标上边，目标在正上方时落到下边', () => {
  const c = canvasOf(graph, undefined)
  // ship 在第 2 行第 1 个（x 0），build 在第 1 行第 2 个（x 256）：不在正上方，落到上边
  assert.deepEqual(
    c.edges.map(e => [e.from, e.to, e.back, e.sourceHandle, e.targetHandle, e.label]),
    [
      ['plan', 'build', false, 'out', 'in', undefined],
      ['build', 'test', false, 'out', 'in', undefined],
      ['test', 'review', false, 'out', 'in', undefined],
      ['review', 'ship', false, 'out', 'in', undefined],
      ['test', 'build', true, 'back-out', 'back-in-top', '不通过'],
      ['ship', 'build', true, 'back-out', 'back-in-top', '不通过'],
    ],
  )
  // 目标在正上方（a 是第 6 个：第 2 行第 2 列，build 在第 1 行第 2 列）：落到下边
  const tall = canvasOf(
    {
      nodes: [...graph.nodes, { id: 'a', kind: 'agent', role: 'x' }, { id: 'b', kind: 'agent', role: 'x' }, { id: 'c', kind: 'agent', role: 'x' }, { id: 'd', kind: 'gate' }],
      edges: [{ from: 'a', to: 'build', kind: 'back', label: '打回' }],
    },
    undefined,
  )
  assert.equal(tall.edges[0]!.targetHandle, 'back-in-bottom')
})

test('连到不存在的节点的线不画', () => {
  assert.deepEqual(
    canvasOf(
      {
        nodes: [graph.nodes[0]!],
        edges: [{ from: 'plan', to: 'nowhere', kind: 'next' }],
      },
      undefined,
    ).edges,
    [],
  )
})
