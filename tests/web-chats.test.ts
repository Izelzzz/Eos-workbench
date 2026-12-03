// 对话页的纯逻辑（web/src/chats/reads.ts、ChatsPage 的路由）：读了什么的说法、卡片放在哪条消息后面、地址。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseChatRoute } from '../web/src/chats/ChatsPage.tsx'
import { placeCards, readLabel } from '../web/src/chats/reads.ts'

const r = (tool: string, args: unknown = {}, isError = false) => ({ tool, args: JSON.stringify(args), isError })

test('读了什么用中文写：工具名换成说法，参数只列短的值（种类也换成中文）', () => {
  assert.equal(readLabel(r('list_repos')), '读了仓库列表')
  assert.equal(readLabel(r('get_convention', { kind: 'workflow', name: 'standard' })), '读了约定 工作流 standard')
  assert.equal(readLabel(r('get_task', { id: 't-0147' })), '读了任务 t-0147')
  assert.equal(readLabel(r('get_task', { id: 't-1' }, true)), '读了任务 t-1（出错）')
  assert.equal(readLabel({ tool: 'list_tasks', args: '不是 JSON', isError: false }), '读了任务列表')
  assert.equal(readLabel(r('unknown_tool')), '读了unknown_tool')
})

test('提议不列参数：提议任务的需求、提议约定的内容都不出现', () => {
  assert.equal(readLabel(r('propose_task', { title: 'x', repo: '/r', workflow: 'standard', request: '一大段需求' })), '提议任务')
  assert.equal(readLabel(r('propose_convention', { kind: 'workflow', name: 'standard', content: 'name: standard', rationale: '理由' })), '提议修改约定')
  assert.equal(readLabel(r('propose_task', {}, true)), '提议任务（出错）')
})

test('卡片放在提出它的那一轮回复后面；这一轮还没有回复的放在最后（-1）', () => {
  const log = [
    { seq: 1, at: 100, role: 'user' },
    { seq: 2, at: 200, role: 'assistant' },
    { seq: 3, at: 300, role: 'user' },
    { seq: 4, at: 400, role: 'error' },
    { seq: 5, at: 500, role: 'user' },
  ]
  const cards = placeCards(log, [
    { at: 150, id: 'a' },
    { at: 350, id: 'b' },
    { at: 120, id: 'c' },
    { at: 550, id: 'd' },
  ])
  assert.deepEqual(
    [...cards.entries()].map(([k, v]) => [k, v.map(c => c.id)]),
    [
      [2, ['c', 'a']],
      [4, ['b']],
      [-1, ['d']],
    ],
  )
})

test('地址：#/chat 是新对话，#/chat/<id> 是一个对话，#/chat/all 是全部对话，#/chat/archived 是已归档的，别的不是对话页', () => {
  assert.deepEqual(parseChatRoute('#/chat'), { view: 'chat' })
  assert.deepEqual(parseChatRoute('#/chat/c0a1b2'), { view: 'chat', id: 'c0a1b2' })
  assert.deepEqual(parseChatRoute('#/chat/all'), { view: 'all', archived: false })
  assert.deepEqual(parseChatRoute('#/chat/archived'), { view: 'all', archived: true })
  assert.equal(parseChatRoute('#/chat/../x'), undefined)
  assert.equal(parseChatRoute('#/tasks'), undefined)
})
