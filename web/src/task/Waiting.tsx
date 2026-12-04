import type { TaskDetail } from '../api.ts'
import { GateCard } from '../workbench/GateCard.tsx'
import { QuestionCard } from '../workbench/QuestionCard.tsx'
import { titleOf } from './model.ts'

const repoOf = (t: TaskDetail) => (t.remote === undefined ? (t.repo.split('/').filter(Boolean).at(-1) ?? t.repo) : t.remote.name)

/** 这个阶段最近一次有动静的时刻：卡片上「几分钟前」用 */
const lastAt = (t: TaskDetail, node: string | undefined) => {
  const n = t.trace.children.find(s => s.id === node)
  return Math.max(n?.start ?? 0, ...(n?.children.map(c => c.start) ?? [0])) || Date.now()
}

/**
 * 等你处理：任务停在人验收的卡点上时是验收卡片（通过，或写意见打回），在等你回答时是提问卡片。
 * 和工作台上的是同一张卡片；处理完由平台让任务接着跑，页面马上刷新
 */
export function Waiting({ task, onDone, notify }: { task: TaskDetail; onDone: (notice?: string) => void; notify: (notice: string) => void }) {
  const base = { taskId: task.id, title: titleOf(task.request), repo: repoOf(task) }
  if (task.status === 'waiting_accept' && task.gate?.waiting === true)
    return (
      <GateCard
        key={`${task.gate.node}-${task.gate.round}`}
        item={{ kind: 'gate', ...base, node: task.gate.node, round: task.gate.round, at: lastAt(task, task.gate.node) }}
        onDone={onDone}
        reload={() => onDone()}
        notify={notify}
        taskLink={false}
      />
    )
  if (task.status === 'waiting_user' && task.question !== undefined)
    return (
      <QuestionCard
        key={task.question.id}
        item={{ kind: 'question', ...base, ...(task.question.node === undefined ? {} : { node: task.question.node }), at: lastAt(task, task.question.node), question: task.question }}
        onDone={onDone}
        taskLink={false}
      />
    )
  return null
}
