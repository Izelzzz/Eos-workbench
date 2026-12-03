// 对话里 agent 读了哪些数据、提了什么：工具名换成人看得懂的说法。纯函数，页面和测试共用。

/** 读数据的工具 → 读了什么 */
const READS: Record<string, string> = {
  list_conventions: '约定列表',
  get_convention: '约定',
  convention_history: '约定的历史版本',
  list_tasks: '任务列表',
  get_task: '任务',
  get_task_trace: '任务的过程',
  get_task_metrics: '任务的用量',
  get_task_changes: '任务的改动',
  list_repos: '仓库列表',
}

/** 提议的工具：只写提了什么，不列参数（参数是整段内容或需求，卡片上有） */
const PROPOSALS: Record<string, string> = {
  propose_convention: '提议修改约定',
  propose_task: '提议任务',
}

const KINDS: Record<string, string> = { workflow: '工作流', template: 'Agent 模板', doc: '文档', skill: '技能' }

/** 参数里的值，例如 {kind: workflow, name: standard} → 「工作流 standard」；长文本（内容、理由、需求）不列 */
const argsText = (args: string): string => {
  try {
    const v = JSON.parse(args) as Record<string, unknown>
    return Object.entries(v)
      .filter(([k]) => !['content', 'rationale', 'request', 'title'].includes(k))
      .map(([k, x]) => (k === 'kind' && typeof x === 'string' ? (KINDS[x] ?? x) : typeof x === 'object' && x !== null ? JSON.stringify(x) : String(x)))
      .join(' ')
  } catch {
    return ''
  }
}

/** 一次读取或提议的说法：「读了约定 工作流 standard」「提议任务」；出错的后面标「（出错）」 */
export const readLabel = (r: { tool: string; args: string; isError: boolean }): string => {
  const failed = r.isError ? '（出错）' : ''
  const proposal = PROPOSALS[r.tool]
  if (proposal !== undefined) return `${proposal}${failed}`
  const what = argsText(r.args)
  return `读了${READS[r.tool] ?? r.tool}${what === '' ? '' : ` ${what}`}${failed}`
}

/**
 * 卡片（提议、任务提议）放在哪条消息后面：这一轮的回复（或「没有回复」）是提议之后第一条 agent 的记录。
 * 返回消息的序号 → 放在它后面的卡片；这一轮还没结束的卡片放在 -1（列表最后）。
 */
export const placeCards = <C extends { at: number }>(log: { seq: number; at: number; role: string }[], cards: C[]): Map<number, C[]> => {
  const out = new Map<number, C[]>()
  for (const c of [...cards].sort((a, b) => a.at - b.at)) {
    const reply = log.find(m => m.role !== 'user' && m.at >= c.at)
    const key = reply?.seq ?? -1
    out.set(key, [...(out.get(key) ?? []), c])
  }
  return out
}
