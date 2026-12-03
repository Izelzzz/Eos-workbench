// 全部对话的纯逻辑：按时间分组、搜索。页面和测试共用。

export type Group = '今天' | '昨天' | '最近 7 天' | '更早'
export const GROUPS: Group[] = ['今天', '昨天', '最近 7 天', '更早']

/** 按本地时间的日历日分组：今天、昨天、最近 7 天（往前 2–6 天）、更早 */
export const groupOf = (at: number, now: number): Group => {
  const day = (t: number) => {
    const d = new Date(t)
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000
  }
  const ago = day(now) - day(at)
  return ago <= 0 ? '今天' : ago === 1 ? '昨天' : ago < 7 ? '最近 7 天' : '更早'
}

/** 搜索：标题或办成了什么里有这几个字（不分大小写，前后空白不算）；空的搜索全都要 */
export const matches = (c: { title: string; outcome: string[] }, q: string): boolean => {
  const k = q.trim().toLowerCase()
  return k === '' || c.title.toLowerCase().includes(k) || c.outcome.some(o => o.toLowerCase().includes(k))
}

/** 分好组的对话：组按 GROUPS 的顺序，空的组不要；组里保持原来的顺序（最近更新的在前） */
export const grouped = <C extends { updatedAt: number }>(chats: C[], now: number): { group: Group; chats: C[] }[] =>
  GROUPS.map(group => ({ group, chats: chats.filter(c => groupOf(c.updatedAt, now) === group) })).filter(g => g.chats.length > 0)
