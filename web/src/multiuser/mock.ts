// 多人协作原型的假数据：成员、任务上的授权。名字、用户名、时间都是示意
export type Level = 'admin' | 'member'
export type Member = { id: string; name: string; username: string; level: Level; github?: string; seen: string }

export const MEMBERS: Member[] = [
  { id: 'lin', name: '林晓', username: 'linxiao', level: 'admin', github: 'linxiao-dev', seen: '刚刚' },
  { id: 'zhou', name: '周远', username: 'zhouyuan', level: 'member', github: 'zhouyuan', seen: '10 分钟前' },
  { id: 'chen', name: '陈默', username: 'chenmo', level: 'member', github: 'chenmo-dev', seen: '2 小时前' },
  { id: 'su', name: '苏禾', username: 'suhe', level: 'member', seen: '昨天' },
]

export const LEVEL: Record<Level, string> = { admin: '管理员', member: '成员' }

/** 任务上可以授权出去的动作，按后果从轻到重。转交和授权别人不能授权出去 */
export type Action = 'answer' | 'correct' | 'abort' | 'accept'
export const ACTIONS: { id: Action; label: string; note?: string }[] = [
  { id: 'answer', label: '回答提问' },
  { id: 'correct', label: '补充修正' },
  { id: 'abort', label: '中止、重试' },
  { id: 'accept', label: '验收', note: '他点通过后，PR 以负责人的名义开' },
]

export type Grant = { member: string; actions: Action[] }

/** 原型里任务一开始的归属：周远负责，授权给陈默回答提问 */
export const TASK_OWNER = 'zhou'
export const TASK_GRANTS: Grant[] = [{ member: 'chen', actions: ['answer'] }]

export const memberOf = (members: Member[], id: string): Member => members.find(m => m.id === id)!
