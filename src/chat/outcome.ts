// 一个对话办成了什么：全部对话的列表里每个对话下面的一行。纯函数，只看提议和任务提议的记录。
import type { ChatProposal, TaskProposal } from './types.ts'

const KIND = { workflow: '工作流', template: 'Agent 模板' } as const

/** 中文后面接英文开头的词时空一格（「新建 Agent 模板」） */
const cat = (zh: string, word: string) => (/^[A-Za-z]/.test(word) ? `${zh} ${word}` : `${zh}${word}`)

/**
 * 按先后列出：建了哪些任务、保存了哪些约定的第几版、还有哪些提议没处理（每个约定只算最新的一版）、几个任务还没创建。
 * 放弃的、作废的、被新的一版代替的不算。什么都没有时是空数组（只是聊了聊）。
 */
export const outcomeOf = (proposals: ChatProposal[], tasks: TaskProposal[]): string[] => {
  const out: string[] = []
  const created = tasks.flatMap(t => (t.created === undefined ? [] : [t.created.taskId]))
  if (created.length > 0) out.push(`建了任务 ${created.join('、')}`)
  for (const p of proposals) if (p.saved !== undefined) out.push(`${cat('保存了', KIND[p.kind])} ${p.name} 第 ${p.saved.version} 版`)
  const open = proposals.filter(p => p.saved === undefined && p.dropped === undefined && p.voided === undefined && p.replacedBy === undefined)
  for (const p of open) out.push(`${cat(`提议${p.baseVersion === undefined ? '新建' : '修改'}`, KIND[p.kind])} ${p.name}，还没保存`)
  const waiting = tasks.filter(t => t.created === undefined && t.dropped === undefined && t.voided === undefined).length
  if (waiting > 0) out.push(`准备了 ${waiting} 个任务，还没创建`)
  return out
}
