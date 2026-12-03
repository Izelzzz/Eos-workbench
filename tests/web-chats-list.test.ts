// 全部对话的纯逻辑（web/src/chats/list.ts）：按本地日历日分组、搜索。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { grouped, groupOf, matches } from '../web/src/chats/list.ts'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime()
const NOW = at(2026, 11, 28, 9)

test('按本地日历日分组：今天、昨天、最近 7 天（往前 2–6 天）、更早', () => {
  assert.equal(groupOf(at(2026, 11, 28, 0), NOW), '今天')
  assert.equal(groupOf(at(2026, 11, 28, 23), NOW), '今天', '比现在晚一点（时钟不准）也算今天')
  assert.equal(groupOf(at(2026, 11, 27, 23), NOW), '昨天')
  assert.equal(groupOf(at(2026, 11, 26), NOW), '最近 7 天')
  assert.equal(groupOf(at(2026, 11, 22), NOW), '最近 7 天')
  assert.equal(groupOf(at(2026, 11, 21), NOW), '更早')
  assert.equal(groupOf(at(2025, 1, 1), NOW), '更早')
})

test('分组按「今天、昨天、最近 7 天、更早」排，空的组不要，组里保持原来的顺序', () => {
  const chats = [
    { id: 'a', updatedAt: at(2026, 11, 28, 8) },
    { id: 'b', updatedAt: at(2026, 11, 28, 7) },
    { id: 'c', updatedAt: at(2026, 11, 10) },
  ]
  assert.deepEqual(
    grouped(chats, NOW).map(g => [g.group, g.chats.map(c => c.id)]),
    [
      ['今天', ['a', 'b']],
      ['更早', ['c']],
    ],
  )
})

test('搜索：标题或办成了什么里有这几个字（不分大小写、前后空白不算）；空的搜索全都要', () => {
  const c = { title: '发布流程加一步 Security 扫描', outcome: ['建了任务 t-0147'] }
  assert.equal(matches(c, ''), true)
  assert.equal(matches(c, '  '), true)
  assert.equal(matches(c, '发布'), true)
  assert.equal(matches(c, ' security '), true)
  assert.equal(matches(c, 't-0147'), true)
  assert.equal(matches(c, '凭据'), false)
})
