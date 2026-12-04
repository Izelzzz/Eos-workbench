// 画板的纯逻辑（web/src/chats/canvas.ts）：节点放在哪、包括删掉的阶段、回头的连线落在哪一边。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canvasOf, NODE, positionOf, routePath } from '../web/src/chats/canvas.ts'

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

test('连线：挨着的往下走的连左右；回头的走上方的空隙，每条一道', () => {
  const c = canvasOf(graph, undefined)
  assert.deepEqual(
    c.edges.map(e => [e.from, e.to, e.back, e.sourceHandle, e.targetHandle, e.label, e.route]),
    [
      ['plan', 'build', false, 'out', 'in', undefined, undefined],
      ['build', 'test', false, 'out', 'in', undefined, undefined],
      ['test', 'review', false, 'out', 'in', undefined, undefined],
      ['review', 'ship', false, 'out', 'in', undefined, undefined],
      ['test', 'build', true, 'above-out', 'above-in', '不通过', { side: 'top', lane: 0 }],
      ['ship', 'build', true, 'above-out', 'above-in', '不通过', { side: 'top', lane: 1 }],
    ],
  )
})

test('跨过删掉的阶段往下走的线走下方的空隙，不从删掉的阶段后面穿过', () => {
  const stages = {
    total: 2,
    changed: 1,
    other: [],
    stages: [
      { id: 'plan', kind: 'agent' as const, change: 'same' as const, details: [] },
      { id: 'docs', kind: 'agent' as const, change: 'removed' as const, details: [] },
      { id: 'build', kind: 'agent' as const, change: 'same' as const, details: [] },
    ],
  }
  const c = canvasOf({ nodes: graph.nodes.slice(0, 2), edges: [graph.edges[0]!] }, stages)
  assert.deepEqual(
    c.edges.map(e => [e.from, e.to, e.sourceHandle, e.targetHandle, e.route]),
    [['plan', 'build', 'below-out', 'below-in', { side: 'bottom', lane: 0 }]],
  )
})

// 路径里的每个点：M、V、H 依次给出的坐标
const points = (path: string) => {
  const out: [number, number][] = []
  let x = 0
  let y = 0
  for (const [, op, v] of path.matchAll(/([MVH]) (-?[\d.]+)(?: (-?[\d.]+))?/g)) {
    if (op === 'M') [x, y] = [Number(v), Number(path.match(/^M [\d.-]+ ([\d.-]+)/)![1])]
    else if (op === 'V') y = Number(v)
    else x = Number(v)
    out.push([x, y])
  }
  return out
}

test('绕着走的线只走空隙：横线在两行之间，竖线在两列之间，不碰任何节点', () => {
  // 每行 4 个：从第 2 行第 1 个（index 4）回到第 1 行第 2 个（index 1），中间隔着 index 0
  const at = (i: number) => {
    const p = positionOf(i)
    return { cx: p.x + NODE.w / 2, top: p.y, bottom: p.y + NODE.h }
  }
  const inside = ([x, y]: [number, number]) =>
    [0, 1, 2, 3, 4, 5, 6, 7].some(i => {
      const p = positionOf(i)
      return x > p.x && x < p.x + NODE.w && y > p.y && y < p.y + NODE.h
    })
  const segments = (pts: [number, number][]) =>
    pts.slice(1).flatMap((p, i) => Array.from({ length: 21 }, (_, k): [number, number] => [pts[i]![0] + ((p[0] - pts[i]![0]) * k) / 20, pts[i]![1] + ((p[1] - pts[i]![1]) * k) / 20]))
  for (const lane of [0, 1, 2, 3]) {
    const up = routePath(at(4).cx, at(4).top, at(1).cx, at(1).top, 'top', lane)
    assert.equal(segments(points(up.path)).filter(inside).length, 0, up.path)
    const same = routePath(at(3).cx, at(3).top, at(1).cx, at(1).top, 'top', lane)
    assert.equal(segments(points(same.path)).filter(inside).length, 0, same.path)
    const down = routePath(at(2).cx, at(2).bottom, at(5).cx, at(5).bottom, 'bottom', lane)
    assert.equal(segments(points(down.path)).filter(inside).length, 0, down.path)
  }
  // 不同的道错开：同一处的几条线不重叠，标签也不在同一高度
  const ys = [0, 1, 2, 3].map(l => routePath(at(3).cx, at(3).top, at(1).cx, at(1).top, 'top', l).labelY)
  assert.equal(new Set(ys).size, 4)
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

test('画板的阶段说明也去掉只说「改了」的话（和卡片同一个过滤）', () => {
  const c = canvasOf(
    { nodes: [{ id: 'spec', kind: 'agent', role: 'w' }], edges: [] },
    { total: 1, changed: 1, other: [], stages: [{ id: 'spec', kind: 'agent', change: 'modified', details: ['工作说明改了', '轮数 5 → 3'] }] },
  )
  assert.deepEqual(c.nodes[0]!.details, ['轮数 5 → 3'])
})
