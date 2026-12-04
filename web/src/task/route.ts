// 任务详情页的地址：#/tasks/<任务>?node=<阶段>&call=<调用>&step=<步骤>，三个参数都可以不写。
// 别的页面（例如改进详情页的证据）用 taskHref 链到某个阶段、某次调用或某一步。

export type TaskRoute = { id: string; node?: string; call?: string; step?: string }

export const parseTaskRoute = (hash: string): TaskRoute | undefined => {
  // 任务编号后面的其他路径（旧页面也能打开这种地址）忽略，只认 ? 后面的参数
  const m = /^#\/tasks\/([\w-]+)(?:\/[^?]*)?(?:\?(.*))?$/.exec(hash)
  if (m === null) return undefined
  const q = new URLSearchParams(m[2] ?? '')
  const pick = (k: string) => {
    const v = q.get(k)
    return v === null || v === '' ? {} : { [k]: v }
  }
  return { id: m[1]!, ...pick('node'), ...pick('call'), ...pick('step') }
}

export const taskHref = (r: TaskRoute): string => {
  const q = new URLSearchParams()
  for (const k of ['node', 'call', 'step'] as const) if (r[k] !== undefined) q.set(k, r[k]!)
  const s = q.toString()
  return `#/tasks/${r.id}${s === '' ? '' : `?${s}`}`
}
