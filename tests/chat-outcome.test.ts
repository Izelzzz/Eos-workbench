// 对话办成了什么（src/chat/outcome.ts）：全部对话的列表里每个对话下面那一行。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outcomeOf } from '../src/chat/outcome.ts'
import type { ChatProposal, TaskProposal } from '../src/chat/types.ts'

const p = (o: Partial<ChatProposal>): ChatProposal => ({ id: 1, chatId: 'c', call: 'k', at: 1, kind: 'workflow', name: 'standard', baseVersion: 12, content: '', rationale: '', permissions: [], ...o })
const t = (o: Partial<TaskProposal>): TaskProposal => ({ id: 1, chatId: 'c', call: 'k', at: 1, title: 'x', input: { repo: 'r', workflow: 'standard', request: 'q' }, ...o })

test('建了的任务、保存的版本、没处理的提议（每个只算最新的一版）、没创建的任务；放弃、作废、被代替的不算', () => {
  const at = { actor: 'web' as const, at: 2 }
  assert.deepEqual(
    outcomeOf(
      [
        p({ id: 1, saved: { version: 13, ...at } }),
        p({ id: 2, name: 'release', replacedBy: 3 }),
        p({ id: 3, name: 'release' }),
        p({ id: 4, kind: 'template', name: 'reviewer', baseVersion: undefined }),
        p({ id: 5, name: 'docs-only', dropped: at }),
        p({ id: 6, name: 'x', voided: '调用了别的工具' }),
        // 同一个约定没处理的有两条（两轮各提了一次）：只算最新的一条
        p({ id: 7, name: 'feature', baseVersion: 3 }),
        p({ id: 8, name: 'feature', baseVersion: 3 }),
        // 约定已经有了更新的版本：这条存不了了
        p({ id: 9, name: 'docs', baseVersion: 1 }),
      ],
      [t({ id: 1, created: { taskId: 't-0147', ...at, input: t({}).input } }), t({ id: 2 }), t({ id: 3 }), t({ id: 4, dropped: at }), t({ id: 5, voided: '作废' })],
      (_kind, name) => ({ standard: 13, release: 12, feature: 3, docs: 2 })[name],
    ),
    [
      '建了任务 t-0147',
      '保存了工作流 standard 第 13 版',
      '提议修改工作流 release，还没保存',
      '提议新建 Agent 模板 reviewer，还没保存',
      '提议修改工作流 feature，还没保存',
      '提议修改工作流 docs，已过期',
      '准备了 2 个任务，还没创建',
    ],
  )
})

test('只是聊了聊：什么都没有', () => {
  assert.deepEqual(
    outcomeOf([], [], () => undefined),
    [],
  )
})
